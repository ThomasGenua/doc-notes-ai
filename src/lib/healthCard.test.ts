import { describe, it, expect } from 'vitest';
import { validateHealthCard } from './healthCard';

describe('validateHealthCard', () => {
  it('accepts a Luhn-valid Ontario number with version code', () => {
    expect(validateHealthCard('ON', '9876 543 217 AB').valid).toBe(true);
  });
  it('rejects an Ontario number with a bad check digit', () => {
    expect(validateHealthCard('ON', '9876543218').valid).toBe(false);
  });
  it('accepts a valid BC PHN and rejects one not starting with 9', () => {
    expect(validateHealthCard('BC', '9123400001').valid).toBe(true);
    expect(validateHealthCard('BC', '1123456785').valid).toBe(false);
  });
  it('requires 4 letters + 8 digits in Quebec', () => {
    expect(validateHealthCard('QC', 'ABCD 1234 5678').valid).toBe(true);
    expect(validateHealthCard('QC', '123412345678').valid).toBe(false);
  });
  it('requires 9 digits in Alberta and 12 in Newfoundland', () => {
    expect(validateHealthCard('AB', '123456789').valid).toBe(true);
    expect(validateHealthCard('AB', '123456789012').valid).toBe(false);
    expect(validateHealthCard('NL', '123456789012').valid).toBe(true);
  });
  it('rejects empty input', () => {
    expect(validateHealthCard('ON', '').valid).toBe(false);
  });
});
