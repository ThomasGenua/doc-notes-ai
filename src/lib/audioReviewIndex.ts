import { encodeWav, TARGET_SAMPLE_RATE } from './audio';

export interface AudioReviewSegment { start: number; end: number; text: string }
export interface AudioReviewIndex { identity: string; transcript: string; segments: AudioReviewSegment[] }

/** Known recording boundaries, not inferred word/sentence timestamps. */
export async function recordingReviewChunks(blob: Blob): Promise<Array<{ start: number; end: number; audio: Blob }>> {
  if (blob.size > 40 * 1024 * 1024 || blob.size < 46) throw new Error('Audio indexing supports recordings up to 20 minutes in the app’s mono WAV format.');
  const buffer = await blob.arrayBuffer();
  const view = new DataView(buffer);
  const tag = (offset: number) => String.fromCharCode(...new Uint8Array(buffer, offset, 4));
  // This intentionally accepts only encodeWav's format. Do not guess at byte
  // offsets for compressed audio, extra RIFF chunks, or different sample rates.
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(12) !== 'fmt ' || tag(36) !== 'data'
    || view.getUint32(16, true) !== 16 || view.getUint16(20, true) !== 1
    || view.getUint16(22, true) !== 1 || view.getUint32(24, true) !== TARGET_SAMPLE_RATE
    || view.getUint16(34, true) !== 16 || view.getUint16(32, true) !== 2
    || view.getUint32(40, true) !== buffer.byteLength - 44 || (buffer.byteLength - 44) % 2 !== 0) {
    throw new Error('This audio format cannot be indexed safely. Use the full recording player.');
  }
  const count = (buffer.byteLength - 44) / 2;
  if (count > 20 * 60 * TARGET_SAMPLE_RATE) throw new Error('Audio indexing is limited to 20 minutes. Use the full recording player for this encounter.');
  const chunks = [];
  const samplesPerChunk = 60 * TARGET_SAMPLE_RATE;
  for (let offset = 0; offset < count; offset += samplesPerChunk) {
    const length = Math.min(samplesPerChunk, count - offset);
    const samples = new Int16Array(length);
    for (let i = 0; i < length; i++) samples[i] = view.getInt16(44 + (offset + i) * 2, true);
    chunks.push({ start: offset / TARGET_SAMPLE_RATE, end: (offset + length) / TARGET_SAMPLE_RATE, audio: encodeWav([samples]) });
  }
  return chunks;
}

/** Ambiguous, short, edited, or cross-boundary quotes receive no shortcut. */
export function audioSegmentForQuote(index: AudioReviewIndex | null, identity: string, transcript: string, quote: string): AudioReviewSegment | null {
  if (!index || index.identity !== identity || index.transcript !== transcript || quote.trim().length < 12) return null;
  const text = quote.trim();
  if (transcript.indexOf(text) < 0 || transcript.indexOf(text) !== transcript.lastIndexOf(text)) return null;
  const matches = index.segments.filter(s => s.text.includes(text));
  if (matches.length !== 1 || matches[0].text.indexOf(text) !== matches[0].text.lastIndexOf(text)) return null;
  return matches[0];
}
