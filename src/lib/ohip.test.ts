import { describe, expect, it } from 'vitest';
import { claimTotalCents, formatCents, healthNumberValid } from './ohip';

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
