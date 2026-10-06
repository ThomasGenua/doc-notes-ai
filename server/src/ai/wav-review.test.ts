import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_AUDIO_BYTES, MAX_SEGMENTS, SAMPLE_RATE, wavLayout, wavPiece, pieceWav } from './wav-review.js';

function header(seconds: number) {
  const bytes = 44 + seconds * SAMPLE_RATE * 2;
  const h = pieceWav(Buffer.alloc(2)).subarray(0, 44);
  h.writeUInt32LE(bytes - 8, 4); h.writeUInt32LE(bytes - 44, 40);
  return { h, bytes };
}
describe('bounded long-visit audio layout', () => {
  it('plans a 90-minute recording from only its header; each range remains at most one minute', () => {
    const { h, bytes } = header(90 * 60);
    assert.equal(bytes, MAX_AUDIO_BYTES);
    const layout = wavLayout(h, bytes);
    assert.equal(layout.totalSegments, MAX_SEGMENTS);
    const last = wavPiece(layout, 89);
    assert.deepEqual(last, { index: 89, start: 5340, end: 5400, from: 44 + 5340 * SAMPLE_RATE * 2, to: bytes - 1 });
    assert.equal(last.to - last.from + 1, 60 * SAMPLE_RATE * 2);
  });
  it('resumes a measured late minute without allocating earlier audio and retains the short final range', () => {
    const { h, bytes } = header(80 * 60 + 7);
    const last = wavPiece(wavLayout(h, bytes), 80);
    assert.equal(last.start, 4800); assert.equal(last.end, 4807);
    assert.equal(last.to - last.from + 1, 7 * SAMPLE_RATE * 2);
  });
  it('refuses oversized recordings, compressed data, inconsistent header lengths and unsafe offsets', () => {
    const over = header(90 * 60 + 1);
    assert.throws(() => wavLayout(over.h, over.bytes), /90 minutes/);
    const format = header(60); format.h.writeUInt16LE(3, 20);
    assert.throws(() => wavLayout(format.h, format.bytes), /cannot be indexed safely/);
    const mismatch = header(60);
    assert.throws(() => wavLayout(mismatch.h, mismatch.bytes + 2), /cannot be indexed safely/);
    assert.throws(() => wavPiece(wavLayout(mismatch.h, mismatch.bytes), 1), /Invalid audio segment/);
    assert.throws(() => pieceWav(Buffer.alloc(60 * SAMPLE_RATE * 2 + 2)), /Invalid audio segment bytes/);
  });
});
