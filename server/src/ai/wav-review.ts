/** Canonical 16 kHz mono PCM16 recorded by this app; byte ranges are measured, never guessed. */
export const SAMPLE_RATE = 16_000;
export const SEGMENT_SECONDS = 60;
export const MAX_SEGMENTS = 90;
export const MAX_AUDIO_BYTES = 44 + SAMPLE_RATE * 2 * SEGMENT_SECONDS * MAX_SEGMENTS;
export class WavReviewError extends Error {}

export interface WavLayout { bytes: number; samples: number; seconds: number; totalSegments: number }
export interface WavPiece { index: number; start: number; end: number; from: number; to: number }

export function wavLayout(header: Buffer, bytes: number): WavLayout {
  if (!Number.isSafeInteger(bytes) || bytes < 46 || bytes > MAX_AUDIO_BYTES) {
    throw new WavReviewError('Audio indexing supports recordings up to 90 minutes in the app’s mono WAV format.');
  }
  const tag = (offset: number) => header.toString('ascii', offset, offset + 4);
  if (header.length !== 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(12) !== 'fmt ' || tag(36) !== 'data' ||
      header.readUInt32LE(4) !== bytes - 8 || header.readUInt32LE(16) !== 16 || header.readUInt16LE(20) !== 1 ||
      header.readUInt16LE(22) !== 1 || header.readUInt32LE(24) !== SAMPLE_RATE || header.readUInt32LE(28) !== SAMPLE_RATE * 2 ||
      header.readUInt16LE(34) !== 16 || header.readUInt16LE(32) !== 2 || header.readUInt32LE(40) !== bytes - 44 || (bytes - 44) % 2 !== 0) {
    throw new WavReviewError('This audio format cannot be indexed safely. Use the full recording player.');
  }
  const samples = (bytes - 44) / 2;
  return { bytes, samples, seconds: samples / SAMPLE_RATE, totalSegments: Math.ceil(samples / (SEGMENT_SECONDS * SAMPLE_RATE)) };
}

export function wavPiece(layout: WavLayout, index: number): WavPiece {
  if (!Number.isInteger(index) || index < 0 || index >= layout.totalSegments) throw new Error('Invalid audio segment');
  const offset = index * SEGMENT_SECONDS * SAMPLE_RATE;
  const length = Math.min(SEGMENT_SECONDS * SAMPLE_RATE, layout.samples - offset);
  return { index, start: offset / SAMPLE_RATE, end: (offset + length) / SAMPLE_RATE, from: 44 + offset * 2, to: 44 + (offset + length) * 2 - 1 };
}

export function pieceWav(pcm: Buffer): Buffer {
  if (!pcm.length || pcm.length % 2 || pcm.length > SEGMENT_SECONDS * SAMPLE_RATE * 2) throw new Error('Invalid audio segment bytes');
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24); header.writeUInt32LE(SAMPLE_RATE * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii'); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Compatibility helper for callers already holding a short recording; jobs use ranges instead. */
export function wavSegments(buffer: Buffer): Array<WavPiece & { wav: Buffer }> {
  const layout = wavLayout(buffer.subarray(0, 44), buffer.length);
  return Array.from({ length: layout.totalSegments }, (_, index) => {
    const piece = wavPiece(layout, index);
    return { ...piece, wav: pieceWav(buffer.subarray(piece.from, piece.to + 1)) };
  });
}
