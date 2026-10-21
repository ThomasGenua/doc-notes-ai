import { describe, expect, it } from 'vitest';
import { summarizeReviewTime, wholeMinutes } from './reviewTimeSummary';

const at = (minute: number) => new Date(Date.UTC(2026, 9, 20, 9, minute)).toISOString();

describe('review time summary', () => {
  it('takes the median of recorded review times and adds them up', () => {
    const summary = summarizeReviewTime([
      { note_id: 'a', duration_ms: 3 * 60_000, created_at: at(1) },
      { note_id: 'b', duration_ms: 1 * 60_000, created_at: at(2) },
      { note_id: 'c', duration_ms: 8 * 60_000, created_at: at(3) },
    ]);
    expect(summary).toEqual({ signed: 3, measured: 3, medianMs: 3 * 60_000, totalMs: 12 * 60_000 });
    // An even count averages the middle two.
    expect(summarizeReviewTime([
      { note_id: 'a', duration_ms: 2 * 60_000, created_at: at(1) },
      { note_id: 'b', duration_ms: 4 * 60_000, created_at: at(2) },
    ]).medianMs).toBe(3 * 60_000);
  });

  it('counts a note once when its approval was recorded twice, keeping the latest', () => {
    const summary = summarizeReviewTime([
      { note_id: 'a', duration_ms: 60_000, created_at: at(1) },
      { note_id: 'a', duration_ms: 5 * 60_000, created_at: at(4) },
      { note_id: 'b', duration_ms: 2 * 60_000, created_at: at(2) },
    ]);
    expect(summary.signed).toBe(2);
    expect(summary.totalMs).toBe(7 * 60_000);
  });

  it('counts signed notes without a recorded time, and never treats a missing time as zero', () => {
    const summary = summarizeReviewTime([
      { note_id: 'a', duration_ms: null, created_at: at(1) },
      { note_id: 'b', duration_ms: 4 * 60_000, created_at: at(2) },
      { note_id: 'c', duration_ms: -5, created_at: at(3) },
    ]);
    expect(summary).toEqual({ signed: 3, measured: 1, medianMs: 4 * 60_000, totalMs: 4 * 60_000 });
    expect(summarizeReviewTime([{ note_id: 'a', duration_ms: null, created_at: at(1) }]).medianMs).toBeNull();
    expect(summarizeReviewTime([])).toEqual({ signed: 0, measured: 0, medianMs: null, totalMs: 0 });
  });

  it('says under a minute instead of rounding up to one', () => {
    expect(wholeMinutes(59_999)).toBeNull();
    expect(wholeMinutes(60_000)).toBe(1);
    expect(wholeMinutes(150_000)).toBe(3);
  });
});
