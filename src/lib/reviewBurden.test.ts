import { describe, expect, it } from 'vitest';
import { ActiveReviewClock, mergeReviewSessions, repeatedStyleSuggestions, summarizeReview, type ReviewSessionSpan } from './reviewBurden';
describe('review summaries', () => {
  it('reports changed sections without storing any text', () => {
    const summary = summarizeReview('Subjective:\nUnchanged\nPlan:\nOld', 'Subjective:\nUnchanged\nPlan:\nNew');
    expect(summary).toEqual({ editedSections: 8, formatChange: null, lengthChange: null });
    expect(summarizeReview('患者的记录', '患者的记录变更').editedSections).toBe(16);
  });
  it('requires repeated edits on three different notes', () => {
    const observation = { note_id: 'one', format_change: 'bullets', length_change: null };
    expect(repeatedStyleSuggestions([observation, observation, observation])).toEqual([]);
    expect(repeatedStyleSuggestions(['a','b','c'].map(note_id => ({ ...observation, note_id })))).toEqual([{ kind: 'bullets', count: 3 }]);
  });
  it('detects formatting changes conservatively', () => {
    const lines = ['First sentence with enough content for a format observation.', 'Second sentence with enough content for a format observation.', 'Third sentence with enough content for a format observation.'];
    expect(summarizeReview(lines.join('\n'), lines.map(s => '- ' + s).join('\n')).formatChange).toBe('bullets');
    expect(summarizeReview('- Short', 'Short').formatChange).toBeNull();
  });
  it('excludes idle, hidden and unfocused time', () => {
    const clock = new ActiveReviewClock();
    expect(clock.read(1000)).toBe(0);
    clock.activity(2000); clock.activity(3000);
    expect(clock.read(90_000)).toBe(31_000);
    clock.activity(100_000); clock.pause(102_000);
    expect(clock.read(200_000)).toBe(33_000);
    clock.activity(201_000);
    expect(clock.read(202_000)).toBe(34_000);
  });
});

describe('mergeReviewSessions', () => {
  const MIN = 60_000;
  const t = (mins: number) => mins * MIN;
  const span = (over: Partial<ReviewSessionSpan>): ReviewSessionSpan => ({
    deviceId: 'device-a', openedAt: 0, effectiveEnd: 0, activeMs: 0, ...over,
  });

  it('returns nothing for no sessions', () => {
    expect(mergeReviewSessions([])).toEqual({ totalActiveMs: 0, sessionCount: 0 });
  });

  it('sums two same-device sessions whose real active windows never overlap, even though their wall-clock spans do', () => {
    // Tab A: opened 0, focused 0-5min (activeMs=5min), left open in the
    // background, closed cleanly at 25min. Tab B: opened at 5min right as A
    // lost focus, focused the whole time it was open, closed at 15min. Same
    // device, so only one of the two could ever have been truly focused at
    // once -- true engagement is 5+10=15min, not the larger session's own
    // 10min claim. An earlier version of this function used max() at the
    // same-device level and reported 10min here; this is exactly the case
    // that caught it.
    const sessions = [
      span({ openedAt: t(0), effectiveEnd: t(25), activeMs: t(5) }),
      span({ openedAt: t(5), effectiveEnd: t(15), activeMs: t(10) }),
    ];
    expect(mergeReviewSessions(sessions)).toEqual({ totalActiveMs: t(15), sessionCount: 2 });
  });

  it('does not let a low-activity session bridge two disjoint high-activity sessions into one and erase half their time', () => {
    // Three tabs on one device: A focused 0-5min then left open until 10min;
    // a near-idle secondary tab C open the whole visit (0-30min, essentially
    // no activity of its own); B focused 25-30min. True engagement is
    // 5+0+5=10min. The max()-based version of this function would instead
    // report 5min -- C's span bridges A and B into one group, and the
    // group's contribution collapses to the single largest claim.
    const sessions = [
      span({ openedAt: t(0), effectiveEnd: t(10), activeMs: t(5) }),
      span({ openedAt: t(20), effectiveEnd: t(30), activeMs: t(5) }),
      span({ openedAt: t(0), effectiveEnd: t(30), activeMs: 0 }),
    ];
    expect(mergeReviewSessions(sessions)).toEqual({ totalActiveMs: t(10), sessionCount: 3 });
  });

  it('clamps a device total to its own wall-clock span, never reporting more active time than the visit could physically hold', () => {
    // A clock-drift bug reporting 40min of activity inside a 5min-wide
    // session must not survive into the total.
    const sessions = [span({ openedAt: t(0), effectiveEnd: t(5), activeMs: t(40) })];
    expect(mergeReviewSessions(sessions)).toEqual({ totalActiveMs: t(5), sessionCount: 1 });
  });

  it('only bounds, never sums, across two different devices -- there is no single-focus guarantee between separate machines', () => {
    const sessions = [
      span({ deviceId: 'laptop', openedAt: t(0), effectiveEnd: t(25), activeMs: t(5) }),
      span({ deviceId: 'tablet', openedAt: t(5), effectiveEnd: t(15), activeMs: t(10) }),
    ];
    // Same numbers as the same-device test above, but the answer must NOT be
    // 15min this time: nothing here proves the two devices' active windows
    // were disjoint, so the conservative cross-device bound (the larger
    // device's own claim, clamped to the merged wall span) applies instead.
    expect(mergeReviewSessions(sessions)).toEqual({ totalActiveMs: t(10), sessionCount: 2 });
  });

  it('adds visits that never overlap, across days and devices: 8 + 8 min on a workstation and 15 min on a laptop between them is 31', () => {
    // Monday and Tuesday at the workstation, an afternoon on the laptop in
    // between. The old code wrapped the workstation's two sessions in one
    // first-to-last span (all of Monday to all of Tuesday), which swallowed the
    // laptop's session and reported the larger of the two claims: 16.
    const DAY = 24 * 60 * MIN;
    const sessions = [
      span({ deviceId: 'workstation', openedAt: 9 * 60 * MIN, effectiveEnd: 9 * 60 * MIN + t(20), activeMs: t(8) }),
      span({ deviceId: 'laptop', openedAt: 15 * 60 * MIN, effectiveEnd: 15 * 60 * MIN + t(30), activeMs: t(15) }),
      span({ deviceId: 'workstation', openedAt: DAY + 9 * 60 * MIN, effectiveEnd: DAY + 9 * 60 * MIN + t(20), activeMs: t(8) }),
    ];
    expect(mergeReviewSessions(sessions)).toEqual({ totalActiveMs: t(31), sessionCount: 3 });
    // Whatever order the rows came back in.
    expect(mergeReviewSessions([...sessions].reverse()).totalActiveMs).toBe(t(31));
  });

  it('counts an overlap once and everything around it in full', () => {
    // Laptop 0-25 (5 active) overlaps tablet 5-15 (10 active): one cluster, the
    // larger claim. Then a separate visit at 60-70 (4 active) adds on top.
    const sessions = [
      span({ deviceId: 'laptop', openedAt: t(0), effectiveEnd: t(25), activeMs: t(5) }),
      span({ deviceId: 'tablet', openedAt: t(5), effectiveEnd: t(15), activeMs: t(10) }),
      span({ deviceId: 'laptop', openedAt: t(60), effectiveEnd: t(70), activeMs: t(4) }),
    ];
    expect(mergeReviewSessions(sessions)).toEqual({ totalActiveMs: t(14), sessionCount: 3 });
  });

  it('chains overlaps: a session that overlaps a cluster joins it, one that only follows it does not', () => {
    const sessions = [
      span({ deviceId: 'a', openedAt: t(0), effectiveEnd: t(10), activeMs: t(6) }),
      span({ deviceId: 'b', openedAt: t(8), effectiveEnd: t(20), activeMs: t(9) }),
      span({ deviceId: 'a', openedAt: t(21), effectiveEnd: t(30), activeMs: t(7) }),
    ];
    // {a 0-10, b 8-20} -> max(6, 9) = 9; a 21-30 stands alone -> 7.
    expect(mergeReviewSessions(sessions).totalActiveMs).toBe(t(16));
  });

  it('clamps each session to its own span, so one bad row cannot inflate a day it did not occupy', () => {
    const sessions = [
      span({ deviceId: 'a', openedAt: t(0), effectiveEnd: t(5), activeMs: t(40) }),
      span({ deviceId: 'a', openedAt: t(100), effectiveEnd: t(110), activeMs: t(4) }),
    ];
    expect(mergeReviewSessions(sessions).totalActiveMs).toBe(t(9));
  });

  it('a session with no readable device id never merges with another, even one that also has none', () => {
    const sessions = [
      span({ deviceId: null, openedAt: t(0), effectiveEnd: t(10), activeMs: t(5) }),
      span({ deviceId: null, openedAt: t(2), effectiveEnd: t(12), activeMs: t(6) }),
    ];
    // Treated as two distinct single-session "devices" and cross-device
    // bounded: max(5,6)=6min, clamped to the merged 0-12min span.
    expect(mergeReviewSessions(sessions)).toEqual({ totalActiveMs: t(6), sessionCount: 2 });
  });

  it('excludes an overnight gap for a session closed only by the server-side timeout, using its last heartbeat as the end', () => {
    // opened 18:00, active 3min, backgrounded; the timeout closer later sets
    // closed_at to the last real heartbeat (18:05), not to whenever it ran.
    const sessions = [span({ openedAt: t(0), effectiveEnd: t(5), activeMs: t(3) })];
    expect(mergeReviewSessions(sessions)).toEqual({ totalActiveMs: t(3), sessionCount: 1 });
  });

  it('rounds and clamps the final total to a 32-bit integer, matching the column it is written to', () => {
    const sessions = [span({ openedAt: 0, effectiveEnd: 3_000_000_000, activeMs: 3_000_000_000.6 })];
    expect(mergeReviewSessions(sessions).totalActiveMs).toBe(2_147_483_647);
  });
});
