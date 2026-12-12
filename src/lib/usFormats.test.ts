import { expect, it } from 'vitest';
import { validState, validZip, validNanp, validNpi, validEin, validTaxonomy, usDate } from './usFormats';

it('checks the NPI using the CMS prefix and keeps leading zeroes in ZIP codes', () => {
  expect(validNpi('1234567893')).toBe(true);
  expect(validNpi('1234567897')).toBe(false);
  expect(validNpi('123456789')).toBe(false);
  expect(validZip('02110-1234')).toBe(true);
  expect(validZip('02110')).toBe(true);
  expect(validZip('2110')).toBe(false);
  expect(validState('DC')).toBe(true);
  expect(validState('XX')).toBe(false);
  expect(validNanp('+1 (617) 555-0100')).toBe(true);
  expect(validNanp('617-055-0100')).toBe(false);
  expect(validEin('12-3456789')).toBe(true);
  expect(validEin('12A3456789')).toBe(false);
  expect(validTaxonomy('207Q00000X')).toBe(true);
  expect(validTaxonomy('207Q')).toBe(false);
  expect(usDate('2000-01-02')).toBe('01/02/2000');
});
