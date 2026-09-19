import { describe, expect, it } from 'vitest';
import { encodeWav, TARGET_SAMPLE_RATE } from './audio';
import { audioSegmentForQuote, recordingReviewChunks, type AudioReviewIndex } from './audioReviewIndex';
describe('recording-segment review index', () => {
  it('uses measured PCM offsets, including the final partial segment', async () => {
    const chunks = await recordingReviewChunks(encodeWav([new Int16Array(61 * TARGET_SAMPLE_RATE)]));
    expect(chunks.map(({ start, end }) => [start,end])).toEqual([[0,60],[60,61]]);
    expect(chunks[1].audio.size).toBe(44 + TARGET_SAMPLE_RATE * 2);
  });
  it('refuses unsupported formats instead of guessing offsets', async () => {
    await expect(recordingReviewChunks(new Blob(['not audio']))).rejects.toThrow();
    await expect(recordingReviewChunks(encodeWav([new Int16Array(100)], 48000))).rejects.toThrow();
  });
  const quote = 'Patient reports persistent cough';
  const index: AudioReviewIndex = { identity: 'one', transcript: quote, segments: [{ start: 60, end: 120, text: quote }] };
  it('links only an exact unique quote in the current recording and transcript', () => {
    expect(audioSegmentForQuote(index, 'one', quote, quote)?.start).toBe(60);
    expect(audioSegmentForQuote(index, 'other', quote, quote)).toBeNull();
    expect(audioSegmentForQuote(index, 'one', quote + ' edited', quote)).toBeNull();
    expect(audioSegmentForQuote(index, 'one', quote, 'cough')).toBeNull();
    expect(audioSegmentForQuote({ ...index, segments: [...index.segments, ...index.segments] }, 'one', quote, quote)).toBeNull();
    expect(audioSegmentForQuote({ ...index, transcript: quote + quote }, 'one', quote + quote, quote)).toBeNull();
  });
});
