import { describe, it, expect } from 'vitest';
import { parseLegacyLots } from './legacyVaccineLots';

/**
 * These guard a one-shot data migration: it runs once per browser and there is
 * no second chance. Dropping a lot here means a clinic's stock and its expiry
 * warnings quietly do not survive the upgrade, and nothing on screen says so.
 */
const valid = {
  vaccine: 'Influenza (Fluzone HD)',
  manufacturer: 'Sanofi',
  lotNumber: 'ABC123',
  expiryDate: '2026-09-01',
  quantityOnHand: 7,
  initialQuantity: 10,
};

describe('parseLegacyLots', () => {
  it('carries a well-formed lot across unchanged', () => {
    expect(parseLegacyLots([valid])).toEqual([
      {
        vaccine: 'Influenza (Fluzone HD)',
        manufacturer: 'Sanofi',
        lotNumber: 'ABC123',
        expiryDate: '2026-09-01',
        quantityOnHand: 7,
        initialQuantity: 10,
      },
    ]);
  });

  it('keeps the good entries when one is malformed', () => {
    // Discarding the whole inventory because one row is bad would lose real
    // stock over a single corrupt entry.
    const out = parseLegacyLots([valid, null, 'nonsense', { vaccine: 'X' }, { ...valid, lotNumber: 'DEF456' }]);
    expect(out.map((l) => l.lotNumber)).toEqual(['ABC123', 'DEF456']);
  });

  it('drops an entry with no expiry date', () => {
    // The expiry warning is the reason to carry stock across. A lot that
    // cannot raise one is not worth importing as if it could.
    expect(parseLegacyLots([{ ...valid, expiryDate: '' }])).toEqual([]);
  });

  it('drops an entry whose expiry date cannot be parsed', () => {
    // Worse than a missing date: it would import a lot whose warning silently
    // never fires.
    expect(parseLegacyLots([{ ...valid, expiryDate: 'next Tuesday' }])).toEqual([]);
  });

  it('drops entries with no vaccine or no lot number', () => {
    expect(parseLegacyLots([{ ...valid, vaccine: '   ' }])).toEqual([]);
    expect(parseLegacyLots([{ ...valid, lotNumber: '' }])).toEqual([]);
  });

  it('defaults a missing initial quantity to what is on hand', () => {
    // Otherwise the badge reads "7/0".
    const [lot] = parseLegacyLots([{ ...valid, initialQuantity: undefined }]);
    expect(lot.initialQuantity).toBe(7);
  });

  it('never reports more used than was ever received', () => {
    const [lot] = parseLegacyLots([{ ...valid, quantityOnHand: 12, initialQuantity: 10 }]);
    expect(lot.initialQuantity).toBeGreaterThanOrEqual(lot.quantityOnHand);
  });

  it('treats a negative or non-numeric count as zero rather than importing it', () => {
    expect(parseLegacyLots([{ ...valid, quantityOnHand: -4, initialQuantity: -4 }])[0].quantityOnHand).toBe(0);
    expect(parseLegacyLots([{ ...valid, quantityOnHand: 'lots', initialQuantity: 'lots' }])[0].quantityOnHand).toBe(0);
  });

  it('tolerates a missing manufacturer', () => {
    const [lot] = parseLegacyLots([{ ...valid, manufacturer: undefined }]);
    expect(lot.manufacturer).toBe('');
  });

  it('survives the shapes storage actually holds when something has gone wrong', () => {
    expect(parseLegacyLots(null)).toEqual([]);
    expect(parseLegacyLots(undefined)).toEqual([]);
    expect(parseLegacyLots({})).toEqual([]);
    expect(parseLegacyLots('[]')).toEqual([]);
    expect(parseLegacyLots([])).toEqual([]);
  });
});
