import { describe, expect, it } from 'vitest';
import { isOutsideReferenceRange } from './labReferenceRange';

describe('isOutsideReferenceRange', () => {
  it('reads a low-high range, inclusive at both ends', () => {
    expect(isOutsideReferenceRange(6.8, '3.5-5.0')).toBe(true);
    expect(isOutsideReferenceRange(3.4, '3.5-5.0')).toBe(true);
    expect(isOutsideReferenceRange(3.5, '3.5-5.0')).toBe(false);
    expect(isOutsideReferenceRange(5.0, '3.5 – 5.0')).toBe(false);
    expect(isOutsideReferenceRange(4.1, '0.4 to 4.0')).toBe(true);
  });

  it('reads upper and lower limits', () => {
    expect(isOutsideReferenceRange(200, '<200')).toBe(true);
    expect(isOutsideReferenceRange(199, '<200')).toBe(false);
    expect(isOutsideReferenceRange(5.7, '<=5.7')).toBe(false);
    expect(isOutsideReferenceRange(5.8, '≤ 5.7')).toBe(true);
    expect(isOutsideReferenceRange(40, '>40')).toBe(true);
    expect(isOutsideReferenceRange(41, '>40')).toBe(false);
    expect(isOutsideReferenceRange(40, '≥40')).toBe(false);
  });

  it('accepts a decimal comma', () => {
    expect(isOutsideReferenceRange(5.2, '3,5-5,0')).toBe(true);
  });

  it('does not guess when it cannot read the range or there is no value', () => {
    expect(isOutsideReferenceRange(5, 'negative')).toBeNull();
    expect(isOutsideReferenceRange(5, '10-2')).toBeNull();
    expect(isOutsideReferenceRange(undefined, '3.5-5.0')).toBeNull();
    expect(isOutsideReferenceRange(5, '')).toBeNull();
  });
});
