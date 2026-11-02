import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ sign: vi.fn(), transcribe: vi.fn(), rows: vi.fn(), post: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  storage: { from: () => ({ createSignedUrl: mocks.sign }) },
  from: () => ({ select: () => { const chain = { eq: () => chain, then: (resolve: (v: unknown) => void) => resolve(mocks.rows()) }; return chain; } }),
} }));
vi.mock('./api/client', () => ({ transcribeAudio: mocks.transcribe, apiPost: mocks.post }));
import { fetchClaimedWithAudio, transcribeRecording } from './recordingStore';

beforeEach(() => {
  vi.restoreAllMocks();
  mocks.sign.mockReset().mockResolvedValue({ data: { signedUrl: 'https://synthetic.invalid/audio' }, error: null });
  mocks.transcribe.mockReset().mockResolvedValue({ data: { text: 'synthetic words' }, error: null });
  mocks.post.mockReset().mockImplementation(async (_path, body) => ({ data: { verified: true, keys: body.expectedKeys }, error: null }));
  vi.stubGlobal('fetch', vi.fn(async () => new Response('synthetic audio')));
});
afterEach(() => vi.unstubAllGlobals());

describe('complete recording recovery', () => {
  const recover = (keys = ['first', 'second']) => transcribeRecording({ recordingId: 'synthetic-recording', segmentKeys: keys, patientId: 'synthetic-patient', language: 'fr' });
  it('refuses any model request while a reserved segment is missing or changed', async () => {
    mocks.post.mockResolvedValueOnce({ data: null, error: { message: 'An upload is unfinished' } });
    expect((await recover()).error?.message).toBe('An upload is unfinished');
    expect(mocks.sign).not.toHaveBeenCalled(); expect(mocks.transcribe).not.toHaveBeenCalled();
    mocks.post.mockResolvedValueOnce({ data: { verified: true, keys: ['changed'] }, error: null });
    expect((await recover()).data).toBeNull(); expect(mocks.transcribe).not.toHaveBeenCalled();
  });
  it('verifies the full recording before transcribing only the new suffix', async () => {
    const result = await transcribeRecording({ recordingId: 'synthetic-recording', segmentKeys: ['first', 'second'], startIndex: 1, patientId: 'synthetic-patient' });
    expect(result.error).toBeNull();
    expect(mocks.post).toHaveBeenCalledWith('/scribe/recordings/reconcile', { recordingId: 'synthetic-recording', patientId: 'synthetic-patient', expectedKeys: ['first', 'second'] });
    expect(mocks.sign.mock.calls.map(call => call[0])).toEqual(['second']);
  });
  it('joins all segments in their stored order and passes the original patient and language', async () => {
    mocks.transcribe.mockResolvedValueOnce({ data: { text: 'first part' }, error: null })
      .mockResolvedValueOnce({ data: { text: 'second part' }, error: null });
    expect(await recover()).toEqual({ data: 'first part second part', error: null, skipped: [] });
    expect(mocks.sign.mock.calls.map(call => call[0])).toEqual(['first', 'second']);
    expect(mocks.transcribe).toHaveBeenNthCalledWith(1, expect.any(Blob), 'recovered-1.wav', 'synthetic-patient', 'fr', true);
  });
  it.each(['', '   '])('recovers the rest and names the silent part instead of failing the recording (%j)', async text => {
    mocks.transcribe.mockResolvedValueOnce({ data: { text: 'first part' }, error: null })
      .mockResolvedValueOnce({ data: { text }, error: null })
      .mockResolvedValueOnce({ data: { text: 'third part' }, error: null });
    const result = await recover(['first', 'second', 'third']);
    expect(result).toEqual({ data: 'first part third part', error: null, skipped: [2] });
    expect(mocks.transcribe).toHaveBeenCalledTimes(3);
  });
  it('still fails when every part is silent, and when a part fails outright', async () => {
    mocks.transcribe.mockResolvedValue({ data: { text: '' }, error: null });
    const silent = await recover(['first', 'second']);
    expect(silent.data).toBeNull();
    expect(silent.error?.message).toMatch(/no speech/i);
    mocks.transcribe.mockReset().mockResolvedValueOnce({ data: { text: 'first part' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'Service unavailable' } });
    const failed = await recover(['first', 'second', 'third']);
    expect(failed.data).toBeNull();
    expect(failed.error?.message).toContain('part 2 of 3');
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

describe('claimed recordings that still hold audio', () => {
  it('lists only those with segments left to remove', async () => {
    mocks.rows.mockReturnValue({ data: [{ id: 'a', status: 'claimed', segment_keys: ['k1'] }, { id: 'b', status: 'claimed', segment_keys: [] }, { id: 'c', status: 'recording', segment_keys: ['k2'] }], error: null });
    // Never a recording that is still open, whatever the query returned.
    expect((await fetchClaimedWithAudio('phys')).data?.map(row => row.id)).toEqual(['a']);
    mocks.rows.mockReturnValue({ data: null, error: { message: 'down' } });
    expect((await fetchClaimedWithAudio('phys')).error?.message).toBe('down');
  });
});
