import { describe, expect, it, vi } from 'vitest';
import { encodeWav, TARGET_SAMPLE_RATE } from './audio';
import { RETRANSCRIBE_PIECE_SECONDS, splitStoredRecording, transcribePieces } from './storedRecording';

/** `seconds` of a ramp, so a piece can be identified by what it holds. */
function recording(seconds: number, rate = TARGET_SAMPLE_RATE): Blob {
  const samples = new Int16Array(Math.round(seconds * rate));
  for (let i = 0; i < samples.length; i++) samples[i] = i % 30_000;
  return encodeWav([samples], rate);
}

const samplesOf = async (blob: Blob) => new Int16Array((await blob.arrayBuffer()).slice(44));
const seconds = async (blob: Blob) => (blob.size - 44) / 2 / TARGET_SAMPLE_RATE;

describe('splitStoredRecording', () => {
  it('leaves a recording that fits in one request as it is', async () => {
    const short = recording(60);
    expect(await splitStoredRecording(short)).toEqual([short]);
  });

  it('cuts a long recording into eight-minute pieces that together are the whole of it', async () => {
    const whole = recording(20 * 60 + 30);
    const pieces = await splitStoredRecording(whole);
    expect(pieces).toHaveLength(3);
    expect(await seconds(pieces[0]!)).toBe(RETRANSCRIBE_PIECE_SECONDS);
    expect(await seconds(pieces[1]!)).toBe(RETRANSCRIBE_PIECE_SECONDS);
    expect(await seconds(pieces[2]!)).toBe(4 * 60 + 30);
    // Nothing dropped or repeated at the seams, and in order.
    const joined = await Promise.all(pieces.map(samplesOf));
    const original = await samplesOf(whole);
    expect(joined.reduce((n, p) => n + p.length, 0)).toBe(original.length);
    let offset = 0;
    for (const part of joined) {
      expect(Array.from(part.slice(0, 5))).toEqual(Array.from(original.slice(offset, offset + 5)));
      offset += part.length;
    }
  });

  it('keeps every piece under the server\'s request limit, even for a long visit', async () => {
    const pieces = await splitStoredRecording(recording(45 * 60));
    expect(pieces.length).toBeGreaterThan(5);
    for (const piece of pieces) expect(piece.size).toBeLessThan(24 * 1024 * 1024);
    // The whole is over the limit; that is the failure this exists to remove.
    expect(recording(45 * 60).size).toBeGreaterThan(24 * 1024 * 1024);
  });

  it('joins a sliver at the end to the piece before it', async () => {
    const pieces = await splitStoredRecording(recording(RETRANSCRIBE_PIECE_SECONDS + 0.5));
    expect(pieces).toHaveLength(1);
  });

  it('keeps the recording\'s own sample rate', async () => {
    const pieces = await splitStoredRecording(recording(9 * 60, 8000));
    expect(pieces).toHaveLength(2);
    const header = new DataView(await pieces[0]!.arrayBuffer());
    expect(header.getUint32(24, true)).toBe(8000);
  });

  it('refuses a large recording it cannot cut, and passes a small one through', async () => {
    const opaque = new Blob([new Uint8Array(25 * 1024 * 1024)], { type: 'audio/webm' });
    await expect(splitStoredRecording(opaque)).rejects.toThrow(/cannot be split|not in a format/i);
    const small = new Blob([new Uint8Array(1000)], { type: 'audio/webm' });
    expect(await splitStoredRecording(small)).toEqual([small]);
  });
});

describe('transcribePieces', () => {
  const pieces = [new Blob(['a']), new Blob(['b']), new Blob(['c'])];

  it('sends the pieces in order and joins the text', async () => {
    const transcribe = vi.fn(async (_piece: Blob, name: string) => ({ data: { text: `text of ${name}` }, error: null }));
    expect(await transcribePieces(pieces, transcribe)).toBe('text of recording-1.wav text of recording-2.wav text of recording-3.wav');
    expect(transcribe.mock.calls.map(call => call[1])).toEqual(['recording-1.wav', 'recording-2.wav', 'recording-3.wav']);
  });

  it('stops at the first piece that fails and says which', async () => {
    const transcribe = vi.fn()
      .mockResolvedValueOnce({ data: { text: 'first' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'Service unavailable', status: 503 } });
    await expect(transcribePieces(pieces, transcribe)).rejects.toThrow('Service unavailable (part 2 of 3)');
    expect(transcribe).toHaveBeenCalledTimes(2);
  });

  it('names an expired session plainly', async () => {
    const transcribe = vi.fn().mockResolvedValue({ data: null, error: { message: 'x', status: 401 } });
    await expect(transcribePieces(pieces, transcribe)).rejects.toThrow('Sign in again');
  });

  it('leaves out a quiet piece but refuses a recording with no words at all', async () => {
    const quiet = vi.fn()
      .mockResolvedValueOnce({ data: { text: 'first' }, error: null })
      .mockResolvedValueOnce({ data: { text: '  ' }, error: null })
      .mockResolvedValueOnce({ data: { text: 'third' }, error: null });
    expect(await transcribePieces(pieces, quiet)).toBe('first third');
    const silent = vi.fn().mockResolvedValue({ data: { text: '' }, error: null });
    await expect(transcribePieces(pieces, silent)).rejects.toThrow('no text');
  });

  it('does not add a part number to a single request', async () => {
    const transcribe = vi.fn().mockResolvedValue({ data: null, error: { message: 'Bad audio', status: 400 } });
    await expect(transcribePieces([pieces[0]!], transcribe)).rejects.toThrow(/^Bad audio$/);
  });
});
