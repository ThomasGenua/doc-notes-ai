import { describe, expect, it, vi } from 'vitest';
import { RecordingFlushQueue } from './recordingFlushQueue';
import { appendPcmChunks } from './pcmCapture';

const audio = (seconds: number, value = 1) => new Int16Array(seconds * 16_000).fill(value);
function deferred() {
  let resolve!: (ok: boolean) => void;
  const promise = new Promise<boolean>(r => { resolve = r; });
  return { promise, resolve };
}

describe('recording flush boundaries', () => {
  it('joins an in-flight segment and drains the short final tail in order', async () => {
    const first = deferred();
    const buffer = [audio(30)];
    const write = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(true);
    const queue = new RecordingFlushQueue(buffer, write);
    const periodic = queue.flush();
    await Promise.resolve();
    buffer.push(audio(3, 2));
    const finish = queue.flush(true);
    expect(write).toHaveBeenCalledTimes(1);
    expect(queue.saving).toBe(true);
    first.resolve(true);
    expect(await periodic).toBe(true);
    expect(await finish).toBe(true);
    expect(write.mock.calls.map(call => call[1])).toEqual([30, 3]);
    expect(queue.saving).toBe(false);
  });

  it.each(['false', 'reject'])('retries an identical batch after %s, before newer audio', async failure => {
    const buffer = [audio(4)];
    const write = vi.fn();
    if (failure === 'reject') write.mockRejectedValueOnce(new Error('offline'));
    else write.mockResolvedValueOnce(false);
    write.mockResolvedValue(true);
    const queue = new RecordingFlushQueue(buffer, write);
    expect(await queue.flush(true)).toBe(false);
    const failed = write.mock.calls[0][0];
    buffer.push(audio(2, 2));
    expect(await queue.flush(true)).toBe(true);
    expect(write.mock.calls.map(call => call[1])).toEqual([4, 4, 2]);
    expect(write.mock.calls[1][0]).toBe(failed);
    expect(queue.failed).toBe(false);
  });

  it('seals a failed partial PCM array against extension while capture resumes', async () => {
    const buffer: Int16Array[] = [];
    appendPcmChunks(buffer, new Int16Array(100).fill(7), 0);
    const write = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const queue = new RecordingFlushQueue(buffer, write);
    await queue.flush(true);
    appendPcmChunks(buffer, new Int16Array(100).fill(9), queue.sealedChunks);
    await queue.flush(true);
    expect(write.mock.calls[0][0][0]).toHaveLength(100);
    expect(write.mock.calls[1][0]).toBe(write.mock.calls[0][0]);
    expect(write.mock.calls[2][0][0]).toEqual(new Int16Array(100).fill(9));
  });

  it('does not spin or skip ahead when an in-flight write fails during finish', async () => {
    const first = deferred();
    const buffer = [audio(30)];
    const write = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(true);
    const queue = new RecordingFlushQueue(buffer, write);
    const periodic = queue.flush();
    await Promise.resolve();
    buffer.push(audio(2));
    const finish = queue.flush(true);
    first.resolve(false);
    expect(await finish).toBe(false);
    await periodic;
    expect(write).toHaveBeenCalledTimes(1);
    expect(queue.failed).toBe(true);
    await queue.flush(true);
    expect(write.mock.calls.map(call => call[1])).toEqual([30, 30, 2]);
  });

  it('honours the periodic threshold and does not duplicate overlapping final requests', async () => {
    const write = vi.fn().mockResolvedValue(true);
    const queue = new RecordingFlushQueue([audio(3)], write);
    await queue.flush();
    expect(write).not.toHaveBeenCalled();
    await Promise.all([queue.flush(true), queue.flush(true), queue.flush(true)]);
    await queue.flush(true);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('cancels future writes and notifications without treating a late response as a new session', async () => {
    const first = deferred();
    const buffer = [audio(30)];
    const write = vi.fn().mockReturnValue(first.promise);
    const changed = vi.fn();
    const queue = new RecordingFlushQueue(buffer, write, changed);
    const save = queue.flush();
    await Promise.resolve();
    buffer.push(audio(3));
    const finish = queue.flush(true);
    queue.cancel();
    changed.mockClear();
    first.resolve(true);
    expect(await save).toBe(false);
    expect(await finish).toBe(false);
    expect(await queue.flush(true)).toBe(false);
    expect(write).toHaveBeenCalledTimes(1);
    expect(changed).not.toHaveBeenCalled();
  });
});
