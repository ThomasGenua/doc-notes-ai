import { describe, expect, it } from 'vitest';
import {
  CompanionOfflineQueue,
  OFFLINE_LIMITS,
  boundReason,
  type QueueRecord,
  type QueueStore,
} from './offlineQueue';

function memoryStore(): QueueStore & { records: Map<string, QueueRecord> } {
  const records = new Map<string, QueueRecord>();
  const key = (encounterId: string, chunkIndex: number) => `${encounterId}:${chunkIndex}`;
  return {
    records,
    async put(record) { records.set(key(record.encounterId, record.chunkIndex), record); },
    async list(encounterId) {
      return [...records.values()].filter(record => record.encounterId === encounterId).sort((a, b) => a.chunkIndex - b.chunkIndex);
    },
    async remove(encounterId, chunkIndex) { records.delete(key(encounterId, chunkIndex)); },
    async count() { return records.size; },
    async clear() { records.clear(); },
  };
}

const SECRET = 'synthetic-pairing-secret-0123456789abcdef';
const ENCOUNTER = 'visit-synthetic';

describe('encrypted companion offline queue', () => {
  it('round-trips PCM in order and never stores the plaintext or the secret', async () => {
    const store = memoryStore(), queue = new CompanionOfflineQueue(store);
    await queue.unlock(SECRET);
    const first = Int16Array.from([1, -2, 3, 400]);
    const second = Int16Array.from([5, 6, 7]);
    expect((await queue.enqueue(ENCOUNTER, 0, 1000, first)).accepted).toBe(true);
    expect((await queue.enqueue(ENCOUNTER, 1, 1000, second)).accepted).toBe(true);

    const stored = [...store.records.values()];
    expect(stored).toHaveLength(2);
    expect(stored.every(record => record.ciphertext.byteLength > 0)).toBe(true);
    expect(stored.every(record => Object.keys(record).sort().join(',') === 'byteLength,chunkIndex,ciphertext,durationMs,encounterId,iv')).toBe(true);
    expect(JSON.stringify(stored)).not.toContain(SECRET);
    expect(JSON.stringify(stored)).not.toContain('synthetic-patient');
    expect([...new Uint8Array(stored[0]!.ciphertext)].join(',')).not.toBe([...new Uint8Array(first.buffer)].join(','));

    const pending = await queue.pending(ENCOUNTER);
    expect(pending.map(chunk => chunk.chunkIndex)).toEqual([0, 1]);
    expect([...pending[0]!.pcm]).toEqual([...first]);
    expect([...pending[1]!.pcm]).toEqual([...second]);
  });

  it('enforces the 30 minute and 200 MB bounds before writing', async () => {
    expect(boundReason(OFFLINE_LIMITS.maxDurationMs, 1)).toBeNull();
    expect(boundReason(OFFLINE_LIMITS.maxDurationMs + 1, 1)).toBe('duration');
    expect(boundReason(1, OFFLINE_LIMITS.maxBytes + 1)).toBe('size');

    const store = memoryStore(), queue = new CompanionOfflineQueue(store);
    await queue.unlock(SECRET);
    const chunk = Int16Array.from([1, 2, 3]);
    expect((await queue.enqueue(ENCOUNTER, 0, OFFLINE_LIMITS.maxDurationMs, chunk)).accepted).toBe(true);
    const refused = await queue.enqueue(ENCOUNTER, 1, 1, chunk);
    expect(refused.accepted).toBe(false);
    if (refused.accepted === false) expect(refused.reason).toBe('duration');
    expect(store.records.size).toBe(1);
  });

  it('warns before the bound rather than only when writing is refused', async () => {
    const queue = new CompanionOfflineQueue(memoryStore());
    await queue.unlock(SECRET);
    const near = Math.ceil(OFFLINE_LIMITS.maxDurationMs * OFFLINE_LIMITS.warningAt);
    expect((await queue.enqueue(ENCOUNTER, 0, near, Int16Array.from([1]))).accepted).toBe(true);
    expect((await queue.usage(ENCOUNTER)).warning).toBe(true);
  });

  it('drops the key and the queue on handoff, so a later read cannot decrypt', async () => {
    const store = memoryStore(), queue = new CompanionOfflineQueue(store);
    await queue.unlock(SECRET);
    await queue.enqueue(ENCOUNTER, 0, 1000, Int16Array.from([1, 2]));
    expect(queue.ready).toBe(true);
    await queue.wipe();
    expect(queue.ready).toBe(false);
    expect(store.records.size).toBe(0);
    await expect(queue.pending(ENCOUNTER)).rejects.toThrow(/Unlock/);
    await expect(queue.enqueue(ENCOUNTER, 0, 1000, Int16Array.from([1]))).rejects.toThrow(/Unlock/);
  });

  it('sends what arrives while it is sending, and leaves a chunk whose upload failed', async () => {
    const store = memoryStore(), queue = new CompanionOfflineQueue(store);
    await queue.unlock(SECRET);
    await queue.enqueue(ENCOUNTER, 0, 1000, Int16Array.from([1]));
    const sent: number[] = [];
    // The microphone is still running: a second chunk lands during the first upload.
    await expect(queue.drain(ENCOUNTER, async chunk => {
      if (chunk.chunkIndex === 0) await queue.enqueue(ENCOUNTER, 1, 1000, Int16Array.from([2]));
      sent.push(chunk.chunkIndex);
    })).resolves.toBe(2);
    expect(sent).toEqual([0, 1]);
    expect(store.records.size).toBe(0);

    await queue.enqueue(ENCOUNTER, 2, 1000, Int16Array.from([3]));
    await expect(queue.drain(ENCOUNTER, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    expect(store.records.size).toBe(1);
  });

  it('clears what an earlier page left, which nobody can read, before it takes a key', async () => {
    const store = memoryStore(), earlier = new CompanionOfflineQueue(store);
    await earlier.unlock(SECRET);
    await earlier.enqueue(ENCOUNTER, 0, 1000, Int16Array.from([1, 2, 3]));
    // Its own page can still send it, so it is not abandoned yet.
    expect(await earlier.discardAbandoned()).toBe(0);
    expect(store.records.size).toBe(1);

    const reopened = new CompanionOfflineQueue(store);
    expect(await reopened.discardAbandoned()).toBe(1);
    await reopened.unlock('the-next-pairing-secret');
    await reopened.enqueue(ENCOUNTER, 0, 1000, Int16Array.from([4]));
    // One unreadable chunk used to make every later send of the visit fail.
    expect((await reopened.pending(ENCOUNTER)).map(chunk => [...chunk.pcm])).toEqual([[4]]);
  });

  it('does not let a second secret decrypt the first session queue', async () => {
    const store = memoryStore(), first = new CompanionOfflineQueue(store);
    await first.unlock(SECRET);
    await first.enqueue(ENCOUNTER, 0, 1000, Int16Array.from([1, 2, 3]));
    const second = new CompanionOfflineQueue(store);
    await second.unlock('a-different-pairing-secret');
    await expect(second.pending(ENCOUNTER)).rejects.toThrow();
  });
});
