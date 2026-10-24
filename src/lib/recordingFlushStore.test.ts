import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ upload: vi.fn(), update: vi.fn(), link: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  storage: { from: () => ({ upload: mocks.upload }) },
  from: () => ({ update: mocks.update }),
} }));
vi.mock('./api/client', () => ({ transcribeAudio: vi.fn() }));
import { flushSegment } from './recordingStore';

beforeEach(() => {
  mocks.upload.mockReset().mockResolvedValue({ data: { path: 'owned/uploaded.wav' }, error: null });
  mocks.update.mockReset().mockReturnValue({ eq: mocks.link });
  mocks.link.mockReset().mockResolvedValue({ error: null });
});
const batch = () => ({ recordingId: 'recording-a', chunks: [new Int16Array(16_000)], priorKeys: ['earlier'], durationSeconds: 31 });

describe('retrying the recording pointer write', () => {
  it.each(['error', 'reject'])('reuses the uploaded object after a link %s', async failure => {
    if (failure === 'error') mocks.link.mockResolvedValueOnce({ error: { message: 'offline' } });
    else mocks.link.mockRejectedValueOnce(new Error('offline'));
    const args = batch();
    expect((await flushSegment(args)).error).not.toBeNull();
    expect(await flushSegment(args)).toEqual({ data: { key: 'owned/uploaded.wav', keys: ['earlier', 'owned/uploaded.wav'] }, error: null });
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls.map(call => call[0].segment_keys)).toEqual([
      ['earlier', 'owned/uploaded.wav'], ['earlier', 'owned/uploaded.wav'],
    ]);
  });

  it('does not reuse the pending key for another recording or segment position', async () => {
    mocks.link.mockResolvedValueOnce({ error: { message: 'offline' } });
    const args = batch();
    await flushSegment(args);
    for (const changed of [{ recordingId: 'recording-b' }, { priorKeys: [] }, { durationSeconds: 32 }]) {
      expect((await flushSegment({ ...args, ...changed })).error).not.toBeNull();
    }
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.link).toHaveBeenCalledTimes(1);
  });

  it('retries an unsuccessful upload but never links a missing key', async () => {
    mocks.upload.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    const args = batch();
    expect((await flushSegment(args)).error).not.toBeNull();
    expect(mocks.link).not.toHaveBeenCalled();
    expect((await flushSegment(args)).error).toBeNull();
    expect(mocks.upload).toHaveBeenCalledTimes(2);
  });
});
