import type { VisitAccountRow } from './api/database.types';
import { describe, expect, it } from 'vitest';
import { ohipBalances, claimTotalCents, formatCents, healthNumberValid } from './ohip';

/**
 * The client-side mirror of the server's checks. Same algorithm, same
 * verdicts — asserted with the same vectors the server suite uses, so the
 * two implementations cannot drift apart without a test noticing on one side.
 */

describe('healthNumberValid', () => {
  it('accepts a balancing number and rejects a transposition', () => {
    expect(healthNumberValid('9876543217')).toBe(true);
    expect(healthNumberValid('8976543217')).toBe(false);
  });

  it('rejects malformed input outright', () => {
    expect(healthNumberValid('123456789')).toBe(false);
    expect(healthNumberValid('12345678901')).toBe(false);
    expect(healthNumberValid('98765A3217')).toBe(false);
    expect(healthNumberValid('')).toBe(false);
  });
});

describe('money', () => {
  it('formats cents without float drift', () => {
    expect(formatCents(3745)).toBe('$37.45');
    expect(formatCents(0)).toBe('$0.00');
    expect(formatCents(100000)).toBe('$1000.00');
    expect(formatCents(5)).toBe('$0.05');
  });

  it('totals a claim across items', () => {
    expect(
      claimTotalCents({
        items: [
          { feeCode: 'A007A', feeCents: 3745, services: 1, serviceDate: '2026-09-04' },
          { feeCode: 'K030A', feeCents: 4000, services: 2, serviceDate: '2026-09-04' },
        ],
      }),
    ).toBe(7745);
    expect(claimTotalCents({ items: [] })).toBe(0);
  });
});

describe('local OHIP balances', () => {
  const visit: VisitAccountRow = {
    patient: 'Synthetic',
    patientId: 'fixture',
    appointmentId: null,
    accountId: null,
    day: '2029-01-01',
    revision: 0,
    stage: null,
    reference: null,
    reason: null,
    reviewMs: 0,
    age: 30,
    localRevision: 'v',
    local: 'submitted',
    amount: 3500,
    paid: 1400,
    carriedFee: 1500,
  };
  it('reports prior adjustments once, excludes draft corrections and separates other workflows', () => {
    expect(
      ohipBalances([
        { ...visit, local: 'draft' },
        { ...visit, localRevision: null },
      ]).totals,
    ).toEqual({
      preparing: 2000,
      submitted: 1500,
      paid: 1400,
      difference: 100,
      rejected: 0,
      awaiting: 0,
    });
    const report = ohipBalances([{ ...visit, local: 'rejected', rejectedFee: 2000 }]);
    expect(report.totals).toEqual({
      preparing: 0,
      submitted: 3500,
      paid: 1400,
      difference: 100,
      rejected: 2000,
      awaiting: 0,
    });
    expect(formatCents(-17)).toBe('-$0.17');
  });
  it('ages only the currently outstanding lines from the upload date', () => {
    const report = ohipBalances([29, 30, 59, 60, 89, 90].map((age) => ({ ...visit, age })));
    expect(report.buckets).toEqual([2000, 4000, 4000, 2000]);
    expect(report.totals.awaiting).toBe(12000);
    expect(report.totals.difference).toBe(600);
  });
});
