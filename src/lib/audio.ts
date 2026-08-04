/**
 * Microphone capture helpers for the ambient scribe.
 *
 * Capture used to buffer raw Float32 samples at the AudioContext's native rate
 * (typically 44.1 or 48 kHz) and only convert on stop. Two things made that
 * untenable once recordings started being retained rather than thrown away:
 *
 *   Memory. Float32 at 48 kHz is ~192 KB per second, so a 20-minute encounter
 *   held ~230 MB of live JS heap before a byte was written. At 16 kHz Int16 the
 *   same recording is ~38 MB, and the conversion happens per chunk instead of
 *   in one pass at the end.
 *
 *   Upload size. The transcription endpoint caps request bodies, and 16-bit
 *   audio at 48 kHz burns that budget almost three times faster than at 16 kHz.
 *
 * 16 kHz mono is also what speech models want, so downsampling on the way in
 * costs no transcription accuracy — the gateway would resample anyway.
 */

export const TARGET_SAMPLE_RATE = 16_000;

/** Bytes of 16 kHz mono PCM per second, WAV header excluded. */
export const BYTES_PER_SECOND = TARGET_SAMPLE_RATE * 2;

/**
 * Resamples one Float32 block to 16 kHz and converts it to Int16.
 *
 * Linear interpolation rather than a windowed-sinc filter: speech content sits
 * well below the 8 kHz Nyquist limit, the input is already band-limited by the
 * microphone, and the aliasing this admits is inaudible against the accuracy
 * ceiling of the transcription model. A proper anti-aliasing filter would be
 * the right call for archival audio; this is a clinical voice recording.
 */
export function downsampleToInt16(input: Float32Array, inputRate: number): Int16Array {
  if (inputRate === TARGET_SAMPLE_RATE) {
    const same = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) same[i] = floatToInt16(input[i]);
    return same;
  }

  const ratio = inputRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.floor(input.length / ratio);
  const output = new Int16Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const position = i * ratio;
    const lower = Math.floor(position);
    const upper = Math.min(lower + 1, input.length - 1);
    const weight = position - lower;
    output[i] = floatToInt16(input[lower] * (1 - weight) + input[upper] * weight);
  }
  return output;
}

function floatToInt16(sample: number): number {
  const clamped = Math.max(-1, Math.min(1, sample));
  return clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
}

/** Wraps 16-bit mono PCM in a WAV container. */
export function encodeWav(chunks: Int16Array[], sampleRate = TARGET_SAMPLE_RATE): Blob {
  const totalSamples = chunks.reduce((n, c) => n + c.length, 0);
  const buffer = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (pos: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(pos + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, totalSamples * 2, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      view.setInt16(offset, chunk[i], true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Splits captured PCM into segments of at most `maxSeconds`, each encoded as a
 * standalone WAV.
 *
 * A long consultation exceeds the transcription endpoint's body limit, and the
 * previous behaviour was an opaque 413 that lost the whole recording. Splitting
 * means the transcript is assembled from several requests instead of failing.
 * Segments are cut on a fixed clock rather than at silence, so a word can land
 * on a boundary — an acceptable trade against losing the recording, and the
 * retained audio is always stored whole regardless of how it was transcribed.
 */
export function segmentForTranscription(
  chunks: Int16Array[],
  maxSeconds: number,
): Blob[] {
  const samplesPerSegment = TARGET_SAMPLE_RATE * maxSeconds;
  const segments: Blob[] = [];
  let current: Int16Array[] = [];
  let currentSamples = 0;

  for (const chunk of chunks) {
    let offset = 0;
    while (offset < chunk.length) {
      const room = samplesPerSegment - currentSamples;
      const take = Math.min(room, chunk.length - offset);
      current.push(chunk.subarray(offset, offset + take));
      currentSamples += take;
      offset += take;

      if (currentSamples >= samplesPerSegment) {
        segments.push(encodeWav(current));
        current = [];
        currentSamples = 0;
      }
    }
  }

  if (currentSamples > 0) segments.push(encodeWav(current));
  return segments;
}

export function durationSeconds(chunks: Int16Array[]): number {
  const samples = chunks.reduce((n, c) => n + c.length, 0);
  return samples / TARGET_SAMPLE_RATE;
}
