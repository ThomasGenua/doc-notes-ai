import { describe, it, expect } from 'vitest';
import { prescribingBlocker, type PrescribingState } from './prescribingGate';

/** Nothing outstanding: every check ran and every check was clean. */
const clear: PrescribingState = {
  allergyWarning: false,
  allergyAcknowledged: false,
  criticalFindingCount: 0,
  safetyAck: false,
  highPgxFlagCount: 0,
  pgxAck: false,
  pgxUnavailable: false,
  pgxUnavailableAck: false,
};

const state = (over: Partial<PrescribingState>): PrescribingState => ({ ...clear, ...over });

describe('prescribingBlocker', () => {
  it('permits a prescription with no findings', () => {
    expect(prescribingBlocker(clear)).toBeNull();
  });

  describe('allergy', () => {
    it('blocks an unacknowledged allergy warning', () => {
      expect(prescribingBlocker(state({ allergyWarning: true }))).toEqual({ kind: 'allergy' });
    });

    it('permits once acknowledged', () => {
      expect(
        prescribingBlocker(state({ allergyWarning: true, allergyAcknowledged: true })),
      ).toBeNull();
    });
  });

  describe('critical safety findings', () => {
    it('blocks while unacknowledged and reports the count', () => {
      expect(prescribingBlocker(state({ criticalFindingCount: 2 }))).toEqual({
        kind: 'critical_safety',
        count: 2,
      });
    });

    it('permits once acknowledged', () => {
      expect(prescribingBlocker(state({ criticalFindingCount: 2, safetyAck: true }))).toBeNull();
    });
  });

  describe('high-severity gene-drug flags', () => {
    it('blocks while unacknowledged and reports the count', () => {
      expect(prescribingBlocker(state({ highPgxFlagCount: 1 }))).toEqual({
        kind: 'high_pgx',
        count: 1,
      });
    });

    it('permits once acknowledged', () => {
      expect(prescribingBlocker(state({ highPgxFlagCount: 1, pgxAck: true }))).toBeNull();
    });
  });

  describe('an unavailable pharmacogenomic check', () => {
    // The regression this whole gate exists for. A failed lookup yields zero
    // flags, so before `pgxUnavailable` existed it was indistinguishable from a
    // screening that ran and found nothing, and passed silently.
    it('blocks even though it produces no flags', () => {
      expect(prescribingBlocker(state({ pgxUnavailable: true, highPgxFlagCount: 0 }))).toEqual({
        kind: 'pgx_unavailable',
      });
    });

    it('permits once acknowledged', () => {
      expect(
        prescribingBlocker(state({ pgxUnavailable: true, pgxUnavailableAck: true })),
      ).toBeNull();
    });

    it('is not satisfied by acknowledging the flag checkbox instead', () => {
      // pgxAck covers "I have read these alerts". It cannot stand in for "I
      // know no alerts were checked for" — they are different statements and a
      // prescriber may only ever have seen the first.
      expect(prescribingBlocker(state({ pgxUnavailable: true, pgxAck: true }))).toEqual({
        kind: 'pgx_unavailable',
      });
    });
  });

  describe('ordering', () => {
    it('surfaces the most serious blocker first', () => {
      const everything = state({
        allergyWarning: true,
        criticalFindingCount: 3,
        highPgxFlagCount: 2,
        pgxUnavailable: true,
      });
      expect(prescribingBlocker(everything)).toEqual({ kind: 'allergy' });
    });

    it('advances to the next blocker as each is acknowledged', () => {
      let s = state({
        allergyWarning: true,
        criticalFindingCount: 3,
        highPgxFlagCount: 2,
        pgxUnavailable: true,
      });
      expect(prescribingBlocker(s)).toEqual({ kind: 'allergy' });

      s = { ...s, allergyAcknowledged: true };
      expect(prescribingBlocker(s)).toEqual({ kind: 'critical_safety', count: 3 });

      s = { ...s, safetyAck: true };
      expect(prescribingBlocker(s)).toEqual({ kind: 'high_pgx', count: 2 });

      s = { ...s, pgxAck: true };
      expect(prescribingBlocker(s)).toEqual({ kind: 'pgx_unavailable' });

      s = { ...s, pgxUnavailableAck: true };
      expect(prescribingBlocker(s)).toBeNull();
    });
  });
});
