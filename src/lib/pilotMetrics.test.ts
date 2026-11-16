import { describe, it, expect } from 'vitest';
import { retainedRatio } from './pilotMetrics';

/**
 * The acceptance ratio is the one metric with real computation in it, and it
 * feeds a number that will be quoted to clinics — "clinicians keep N% of what
 * the AI writes". A wrong ratio is not a bug, it is a false claim about the
 * product, so the cases here pin the semantics rather than just the arithmetic.
 */
describe('retainedRatio', () => {
  it('a note signed as written is 1', () => {
    const note = 'Subjective\nPatient reports improvement.\n\nPlan\nContinue current management.';
    expect(retainedRatio(note, note)).toBe(1);
  });

  it('a note fully rewritten is 0', () => {
    expect(retainedRatio('alpha beta gamma', 'delta epsilon zeta')).toBe(0);
  });

  it('deleting half the draft is 0.5', () => {
    expect(retainedRatio('one two three four', 'one two')).toBe(0.5);
  });

  it('additions do not lower the ratio', () => {
    // The clinician kept everything the AI wrote and added their own paragraph.
    // That is 100% acceptance of the AI text; dividing by the final note would
    // wrongly report a dilution.
    expect(retainedRatio('one two three', 'one two three four five six')).toBe(1);
  });

  it('a corrected number is a real edit', () => {
    // BP 120/80 -> 140/90: two tokens of six differ. The ratio must fall —
    // numeric corrections are precisely the edits the pilot needs to see.
    const ratio = retainedRatio('bp was 120/80 today at rest', 'bp was 140/90 today at rest');
    expect(ratio).toBeLessThan(1);
    expect(ratio).toBeCloseTo(5 / 6, 5);
  });

  it('punctuation and case are not edits', () => {
    expect(retainedRatio('Plan: continue Lisinopril.', 'plan continue lisinopril')).toBe(1);
  });

  it('order matters — a subsequence, not a bag of words', () => {
    // The same words rearranged is a rewrite, and word-frequency comparison
    // would score it 1. LCS only credits tokens that survive in order.
    expect(retainedRatio('a b c d', 'd c b a')).toBeLessThan(0.5);
  });

  it('a repeated token cannot match one occurrence more than once', () => {
    // The classic LCS off-by-one — prev[j] instead of prev[j-1] on a match —
    // lets every "normal" in the draft match the single "normal" in the final,
    // and scores this 1.0. Every other case in this file passes under that
    // bug; this one is here because it is the only one that does not.
    expect(retainedRatio('normal normal normal', 'normal')).toBeCloseTo(1 / 3, 5);
  });

  it('an empty draft yields 0, not NaN', () => {
    expect(retainedRatio('', 'anything at all')).toBe(0);
  });
});
