import { describe, it, expect } from 'vitest';
import {
  downsampleToInt16,
  encodeWav,
  segmentForTranscription,
  durationSeconds,
  TARGET_SAMPLE_RATE,
} from './audio';

describe('downsampleToInt16', () => {
  it('decimates 48 kHz to the 16 kHz target', () => {
    const oneSecond = new Float32Array(48_000).fill(0.5);
    const out = downsampleToInt16(oneSecond, 48_000);
    expect(out.length).toBe(16_000);
    expect(Math.abs(out[100] - 0.5 * 0x7fff)).toBeLessThan(2);
  });

  it('passes through when already at the target rate', () => {
    const out = downsampleToInt16(new Float32Array(16_000).fill(-1), 16_000);
    expect(out.length).toBe(16_000);
    expect(out[0]).toBe(-0x8000);
  });

  it('clamps out-of-range samples at both rails', () => {
    const out = downsampleToInt16(new Float32Array([2, -2]), TARGET_SAMPLE_RATE);
    expect(out[0]).toBe(0x7fff);
    expect(out[1]).toBe(-0x8000);
  });

  it('preserves the amplitude of a speech-band tone', () => {
    // 440 Hz sits far below the 8 kHz Nyquist limit, so linear interpolation
    // should not visibly attenuate it. A collapsed peak here would mean the
    // resampler is destroying signal the transcription model needs.
    const sine = new Float32Array(44_100);
    for (let i = 0; i < sine.length; i++) {
      sine[i] = Math.sin((2 * Math.PI * 440 * i) / 44_100);
    }
    const out = downsampleToInt16(sine, 44_100);
    const peak = Math.max(...Array.from(out).map(Math.abs));
    expect(peak).toBeGreaterThan(0.95 * 0x7fff);
    expect(out.length).toBe(Math.floor(44_100 / (44_100 / 16_000)));
  });
});

describe('encodeWav', () => {
  it('writes a well-formed 16-bit mono header', async () => {
    const wav = encodeWav([new Int16Array(16_000)]);
    expect(wav.size).toBe(44 + 16_000 * 2);

    const view = new DataView(await wav.arrayBuffer());
    const ascii = (start: number, end: number) =>
      String.fromCharCode(...new Uint8Array(view.buffer.slice(start, end)));

    expect(ascii(0, 4)).toBe('RIFF');
    expect(ascii(8, 12)).toBe('WAVE');
    expect(view.getUint32(24, true)).toBe(16_000); // sample rate
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint16(34, true)).toBe(16); // bit depth
    expect(view.getUint32(40, true)).toBe(16_000 * 2); // data chunk size
  });
});

describe('segmentForTranscription', () => {
  const oneSecond = () => new Int16Array(TARGET_SAMPLE_RATE).fill(1000);

  it('splits on the segment boundary and keeps the remainder', () => {
    const segments = segmentForTranscription(Array.from({ length: 10 }, oneSecond), 3);
    expect(segments.length).toBe(4);
    expect(segments[0].size).toBe(44 + 3 * TARGET_SAMPLE_RATE * 2);
    expect(segments[3].size).toBe(44 + 1 * TARGET_SAMPLE_RATE * 2);
  });

  it('loses no audio across the split', () => {
    // The whole point of segmenting is to avoid dropping a long recording, so
    // the split must be lossless rather than merely producing plausible parts.
    const segments = segmentForTranscription(Array.from({ length: 10 }, oneSecond), 3);
    const payload = segments.reduce((n, s) => n + s.size - 44, 0);
    expect(payload).toBe(10 * TARGET_SAMPLE_RATE * 2);
  });

  it('splits a single chunk that straddles several boundaries', () => {
    const segments = segmentForTranscription([new Int16Array(TARGET_SAMPLE_RATE * 5).fill(7)], 2);
    expect(segments.length).toBe(3);
    expect(segments.reduce((n, s) => n + s.size - 44, 0)).toBe(5 * TARGET_SAMPLE_RATE * 2);
  });

  it('does not emit a trailing empty segment on an exact multiple', () => {
    const segments = segmentForTranscription([new Int16Array(TARGET_SAMPLE_RATE * 4)], 2);
    expect(segments.length).toBe(2);
  });

  it('returns nothing for no input', () => {
    expect(segmentForTranscription([], 5)).toEqual([]);
  });
});

describe('durationSeconds', () => {
  it('reports length from the sample count', () => {
    const chunks = Array.from({ length: 10 }, () => new Int16Array(TARGET_SAMPLE_RATE));
    expect(durationSeconds(chunks)).toBe(10);
  });
});
