import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ sign: vi.fn(), transcribe: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  storage: { from: () => ({ createSignedUrl: mocks.sign }) },
} }));
vi.mock('./api/client', () => ({ transcribeAudio: mocks.transcribe }));
import { transcribeRecording } from './recordingStore';

beforeEach(() => {
  vi.restoreAllMocks();
  mocks.sign.mockReset().mockResolvedValue({ data: { signedUrl: 'https://synthetic.invalid/audio' }, error: null });
  mocks.transcribe.mockReset().mockResolvedValue({ data: { text: 'synthetic words' }, error: null });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('synthetic audio')));
});
afterEach(() => vi.unstubAllGlobals());

describe('complete recording recovery', () => {
  const recover = (keys = ['first', 'second']) => transcribeRecording({ segmentKeys: keys, patientId: 'synthetic-patient', language: 'fr' });
  it('joins all segments in their stored order and passes the original patient and language', async () => {
    mocks.transcribe.mockResolvedValueOnce({ data: { text: 'first part' }, error: null })
      .mockResolvedValueOnce({ data: { text: 'second part' }, error: null });
    expect(await recover()).toEqual({ data: 'first part second part', error: null });
    expect(mocks.sign.mock.calls.map(call => call[0])).toEqual(['first', 'second']);
    expect(mocks.transcribe).toHaveBeenNthCalledWith(1, expect.any(Blob), 'recovered-1.wav', 'synthetic-patient', 'fr', true);
  });
  it.each(['', '   '])('never returns a partial transcript when one part is empty (%j)', async text => {
    mocks.transcribe.mockResolvedValueOnce({ data: { text: 'first part' }, error: null })
      .mockResolvedValueOnce({ data: { text }, error: null });
    const result = await recover(['first', 'second', 'third']);
    expect(result.data).toBeNull();
    expect(result.error?.message).toContain('part 2 of 3');
    expect(mocks.transcribe).toHaveBeenCalledTimes(2);
  });
  it('returns a checked failure when the object fetch throws', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'));
    const result = await recover();
    expect(result.data).toBeNull();
    expect(result.error?.message).toContain('part 1 of 2');
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });
  it('returns no partial transcript when a later model request rejects', async () => {
    mocks.transcribe.mockResolvedValueOnce({ data: { text: 'first part' }, error: null }).mockRejectedValueOnce(new Error('offline'));
    expect((await recover()).data).toBeNull();
  });
  it('refuses an empty recording instead of reporting successful recovery', async () => {
    expect((await recover([])).error).not.toBeNull();
    expect(mocks.sign).not.toHaveBeenCalled();
  });
});
