import { describe, expect, it } from 'vitest';
import { compareRevisionNumbers } from './noteRefineNumbers';

describe('compareRevisionNumbers', () => {
  it('flags dropped medication doses and unverified newly introduced numbers', () => {
    const before = 'Vitals: BP 138/84 mmHg. Plan: Continue ramipril 5 mg daily and repeat K+ in 14 days.';
    const after = 'Vitals: BP 138/84 mmHg. Plan: Start ramipril 10 mg daily and repeat K+ in 30 days.';
    const transcript = 'Clinician: Keep your ramipril at 5 mg daily and recheck labs in 14 days.';

    const result = compareRevisionNumbers(before, after, transcript);
    expect(result.dropped).toEqual(['5 mg', '14 days']);
    expect(result.addedUnverified).toEqual(['10 mg', '30 days']);
  });

  it('permits numbers that come directly from the transcript and tolerates unit spacing', () => {
    const before = 'Plan: Naproxen 500mg BID.';
    const after = 'Vitals: HR 76 bpm. Plan: Naproxen 500 mg BID for 5 days.';
    const transcript = 'Clinician: Pulse is 76 bpm. Take naproxen 500 mg twice daily for 5 days.';

    const result = compareRevisionNumbers(before, after, transcript);
    expect(result.dropped).toEqual([]);
    expect(result.addedUnverified).toEqual([]);
  });

  it('ignores isolated single-digit list markers and four-digit calendar years', () => {
    const before = 'Plan:\n1. Rest\n2. Follow up in 2026.';
    const after = 'Plan:\n- Rest\n- Follow up in 2027.';

    const result = compareRevisionNumbers(before, after);
    expect(result.dropped).toEqual([]);
    expect(result.addedUnverified).toEqual([]);
  });
});
