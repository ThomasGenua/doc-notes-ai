import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueueRecord, QueueStore } from './offlineQueue';

vi.mock('@/lib/recordingStore', () => ({ openRecording: vi.fn(), findRecording: vi.fn(), flushSegment: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiPost: vi.fn() }));

import { apiPost } from '@/lib/api/client';
import { findRecording, flushSegment, openRecording } from '@/lib/recordingStore';
import { sendQueuedAudioToReview, recordingIdFor } from './handoff';
import { CompanionOfflineQueue } from './offlineQueue';

function memoryStore(): QueueStore {
  const records = new Map<string, QueueRecord>();
  const key = (encounterId: string, chunkIndex: number) => `${encounterId}:${chunkIndex}`;
  return {
    async put(record) { records.set(key(record.encounterId, record.chunkIndex), record); },
    async list(encounterId) { return [...records.values()].filter(record => record.encounterId === encounterId).sort((a, b) => a.chunkIndex - b.chunkIndex); },
    async remove(encounterId, chunkIndex) { records.delete(key(encounterId, chunkIndex)); },
    async count() { return records.size; },
    async clear() { records.clear(); },
  };
}

const SECRET = 'synthetic-pairing-secret-for-handoff';

describe('phone queue handoff through the existing recording commit route', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.clearAllMocks());

  it('derives one stable recording id from the encounter id', async () => {
    const first = await recordingIdFor('visit-synthetic');
    expect(first).toBe(await recordingIdFor('visit-synthetic'));
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(first).not.toBe(await recordingIdFor('visit-other'));
  });

  it('uploads in order and is idempotent when the same encounter is sent twice', async () => {
    const queue = new CompanionOfflineQueue(memoryStore());
    await queue.unlock(SECRET);
    await queue.enqueue('visit-synthetic', 0, 1000, Int16Array.from([1, 2, 3]));
    await queue.enqueue('visit-synthetic', 1, 1000, Int16Array.from([4, 5, 6]));

    const keys = ['key-0', 'key-1'];
    let uploaded = 0;
    vi.mocked(openRecording).mockResolvedValue({ data: { id: await recordingIdFor('visit-synthetic'), segmentKeys: [], durationSeconds: 0 }, error: null });
    vi.mocked(flushSegment).mockImplementation(async args => ({ data: { key: keys[uploaded]!, keys: keys.slice(0, ++uploaded) }, error: null }));
    vi.mocked(apiPost).mockImplementation(async (_path, body) => {
      const expectedKeys = (body as { expectedKeys: string[] }).expectedKeys;
      return { data: { verified: true, keys: expectedKeys }, error: null };
    });

    const first = await sendQueuedAudioToReview({ queue, pairingSecret: SECRET, encounterId: 'visit-synthetic', physicianId: 'physician', patientId: 'patient' });
    expect(first).toMatchObject({ recordingId: await recordingIdFor('visit-synthetic'), uploaded: 2, verified: true });
    expect(vi.mocked(flushSegment).mock.calls.map(call => call[0].priorKeys)).toEqual([[], ['key-0']]);
    expect((await queue.usage('visit-synthetic')).chunkCount).toBe(0);

    vi.mocked(findRecording).mockResolvedValue({ data: { id: await recordingIdFor('visit-synthetic'), segmentKeys: keys, durationSeconds: 2 }, error: null });
    uploaded = 2;
    const second = await sendQueuedAudioToReview({ queue, pairingSecret: SECRET, encounterId: 'visit-synthetic', physicianId: 'physician', patientId: 'patient' });
    expect(second).toMatchObject({ recordingId: first.recordingId, uploaded: 0, verified: true });
    expect(vi.mocked(openRecording)).toHaveBeenCalledOnce();
    expect(vi.mocked(findRecording).mock.calls[0]![0].id).toBe(vi.mocked(openRecording).mock.calls[0]![0].id);
    expect(vi.mocked(apiPost).mock.calls.filter(([path]) => path === '/scribe/recordings/reconcile')).toHaveLength(2);
  });

  it('keeps audio buffered while the last step was being confirmed', async () => {
    // The whole queue was cleared after the upload, with whatever had been
    // recorded during it, and the screen said it had all been sent.
    const queue = new CompanionOfflineQueue(memoryStore());
    await queue.unlock(SECRET);
    await queue.enqueue('visit-synthetic', 0, 1000, Int16Array.from([1]));
    vi.mocked(openRecording).mockResolvedValue({ data: { id: await recordingIdFor('visit-synthetic'), segmentKeys: [], durationSeconds: 0 }, error: null });
    vi.mocked(flushSegment).mockResolvedValue({ data: { key: 'key-0', keys: ['key-0'] }, error: null });
    vi.mocked(apiPost).mockImplementation(async (_path, body) => {
      await queue.enqueue('visit-synthetic', 1, 1000, Int16Array.from([2]));
      return { data: { verified: true, keys: (body as { expectedKeys: string[] }).expectedKeys }, error: null };
    });

    const result = await sendQueuedAudioToReview({ queue, pairingSecret: SECRET, encounterId: 'visit-synthetic', physicianId: 'physician', patientId: 'patient' });
    expect(result.uploaded).toBe(1);
    expect((await queue.pending('visit-synthetic')).map(chunk => [...chunk.pcm])).toEqual([[2]]);
  });
});
