import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ post: vi.fn(), reserve: vi.fn(), complete: vi.fn(), put: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('./api/client', () => ({ transcribeAudio: vi.fn(), apiPost: mocks.post }));
import { closeRecording, flushSegment } from './recordingStore';
const receipt = { uploadId: 'upload-a', key: 'owned/uploaded.wav', keys: ['earlier', 'owned/uploaded.wav'], verified: true };
beforeEach(() => {
  mocks.reserve.mockReset().mockResolvedValue({ data: { ...receipt, verified: false, url: 'https://synthetic.invalid/upload', headers: { 'If-None-Match': '*' } }, error: null });
  mocks.complete.mockReset().mockResolvedValue({ data: receipt, error: null });
  mocks.post.mockReset().mockImplementation((path, body) => path.endsWith('/reserve') ? mocks.reserve(body) : mocks.complete(body));
  mocks.put.mockReset().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', mocks.put);
});
afterEach(() => vi.unstubAllGlobals());
const batch = () => ({ recordingId: 'recording-a', chunks: [new Int16Array(16_000)], priorKeys: ['earlier'], durationSeconds: 31 });

describe('durable recording upload identity', () => {
  it.each(['error', 'reject'])('reuses the acknowledged PUT after completion %s', async failure => {
    if (failure === 'error') mocks.complete.mockResolvedValueOnce({ data: null, error: { status: 503, message: 'offline' } });
    else mocks.complete.mockRejectedValueOnce(new Error('offline'));
    const args = batch(); expect((await flushSegment(args)).error).not.toBeNull();
    expect(await flushSegment(args)).toEqual({ data: { key: receipt.key, keys: receipt.keys }, error: null });
    expect(mocks.put).toHaveBeenCalledTimes(1); expect(mocks.reserve).toHaveBeenCalledTimes(1);
    expect(mocks.complete.mock.calls.map(call => call[0])).toEqual([
      { recordingId: 'recording-a', uploadId: 'upload-a' }, { recordingId: 'recording-a', uploadId: 'upload-a' },
    ]);
  });
  it('does not reuse a pending batch for another chart position or duration', async () => {
    mocks.complete.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    const args = batch(); await flushSegment(args);
    for (const changed of [{ recordingId: 'recording-b' }, { priorKeys: [] }, { durationSeconds: 32 }]) expect((await flushSegment({ ...args, ...changed })).error).not.toBeNull();
    expect(mocks.put).toHaveBeenCalledTimes(1); expect(mocks.complete).toHaveBeenCalledTimes(1);
  });
  it('reserves before PUT and binds the exact WAV bytes to a hash and size', async () => {
    await flushSegment(batch());
    const data = mocks.reserve.mock.calls[0][0];
    expect(data.sha256).toMatch(/^[a-f0-9]{64}$/); expect(data.byteSize).toBe(32044);
    expect(mocks.post.mock.invocationCallOrder[0]).toBeLessThan(mocks.put.mock.invocationCallOrder[0]);
    expect(mocks.put.mock.calls[0][1]).toMatchObject({ credentials: 'omit', redirect: 'error', headers: { 'If-None-Match': '*' } });
  });
  it('never uploads before a reservation is confirmed', async () => {
    mocks.reserve.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    const args = batch(); expect((await flushSegment(args)).error).not.toBeNull();
    expect(mocks.put).not.toHaveBeenCalled(); expect(mocks.complete).not.toHaveBeenCalled();
    expect((await flushSegment(args)).error).toBeNull();
    expect(mocks.reserve.mock.calls[0][0]).toEqual(mocks.reserve.mock.calls[1][0]);
  });
  it('handles a lost PUT acknowledgement by reusing the reservation and verifying a 412', async () => {
    mocks.put.mockRejectedValueOnce(new Error('ack lost')).mockResolvedValueOnce(new Response(null, { status: 412 }));
    const args = batch(); expect((await flushSegment(args)).error).not.toBeNull();
    expect(mocks.complete).not.toHaveBeenCalled();
    expect((await flushSegment(args)).error).toBeNull();
    expect(mocks.reserve.mock.calls[0][0]).toEqual(mocks.reserve.mock.calls[1][0]);
  });
  it('uses a completed reservation after local memory loss without another PUT', async () => {
    mocks.reserve.mockResolvedValueOnce({ data: receipt, error: null });
    expect((await flushSegment(batch())).error).toBeNull();
    expect(mocks.put).not.toHaveBeenCalled(); expect(mocks.complete).not.toHaveBeenCalled();
  });
  it('does not mistake conditional conflicts for confirmed storage', async () => {
    mocks.put.mockResolvedValueOnce(new Response(null, { status: 409 }));
    expect((await flushSegment(batch())).error).not.toBeNull(); expect(mocks.complete).not.toHaveBeenCalled();
  });
  it('closes through the server without client-supplied deletion keys', async () => {
    mocks.complete.mockResolvedValueOnce({ data: { closed: true, finalCleanupPending: true }, error: null });
    expect((await closeRecording({ recordingId: 'recording-a', status: 'discarded', segmentKeys: ['untrusted/path'] })).data).toBe(true);
    expect(mocks.post).toHaveBeenCalledWith('/scribe/recordings/close', { recordingId: 'recording-a', status: 'discarded' });
  });
});
