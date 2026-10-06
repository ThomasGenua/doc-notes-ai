import { describe, it, expect } from 'vitest';
import { loopState, loopBadge, REPORT_SLA_DAYS, REVIEW_SLA_DAYS, NOT_SENT_SLA_DAYS } from './referralLoop';

const NOW = new Date('2026-08-13T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

const base = {
  status: 'sent',
  urgency: 'routine',
  createdAt: daysAgo(40),
  sentAt: null as string | null,
  reportReceivedAt: null as string | null,
  acknowledgedAt: null as string | null,
};

describe('loopState — precedence', () => {
  it('cancelled short-circuits everything else', () => {
    const state = loopState(
      { ...base, status: 'cancelled', sentAt: daysAgo(100), reportReceivedAt: daysAgo(50) },
      NOW,
    );
    expect(state).toEqual({ stage: 'cancelled', daysWaiting: null, overdue: false });
  });

  it('acknowledged closes the loop even with everything else stale', () => {
    const state = loopState(
      { ...base, sentAt: daysAgo(100), reportReceivedAt: daysAgo(50), acknowledgedAt: daysAgo(1) },
      NOW,
    );
    expect(state).toEqual({ stage: 'closed', daysWaiting: null, overdue: false });
  });

  it('does not treat status=completed, on its own, as closing the loop', () => {
    // The exact failure mode this module exists to stop repeating: a status
    // field standing in for evidence that a report was ever reviewed.
    const state = loopState({ ...base, status: 'completed', sentAt: daysAgo(10) }, NOW);
    expect(state.stage).toBe('awaiting-report');
  });

  it('treats a provider confirmation as transmission without a manual sent status', () => {
    const state = loopState({ ...base, status: 'pending', sentAt: null, providerConfirmedAt: daysAgo(2) }, NOW);
    expect(state.stage).toBe('awaiting-report');
  });

  it('a report outranks "sent" once one has arrived', () => {
    const state = loopState({ ...base, sentAt: daysAgo(20), reportReceivedAt: daysAgo(1) }, NOW);
    expect(state.stage).toBe('awaiting-review');
  });
});

describe('loopState — awaiting-report SLA by urgency', () => {
  it('routine: not overdue at the SLA boundary, overdue just past it', () => {
    const atBoundary = loopState({ ...base, urgency: 'routine', sentAt: daysAgo(REPORT_SLA_DAYS.routine) }, NOW);
    expect(atBoundary.overdue).toBe(false);
    const pastBoundary = loopState(
      { ...base, urgency: 'routine', sentAt: daysAgo(REPORT_SLA_DAYS.routine + 1) },
      NOW,
    );
    expect(pastBoundary.overdue).toBe(true);
  });

  it('stat has a much tighter window than routine', () => {
    const state = loopState({ ...base, urgency: 'stat', sentAt: daysAgo(REPORT_SLA_DAYS.stat + 1) }, NOW);
    expect(state.overdue).toBe(true);
    // The same elapsed time would not yet be overdue for a routine referral.
    const routine = loopState({ ...base, urgency: 'routine', sentAt: daysAgo(REPORT_SLA_DAYS.stat + 1) }, NOW);
    expect(routine.overdue).toBe(false);
  });

  it('treats an unrecognised urgency as routine — the widest window, not the narrowest', () => {
    // A garbage value must not silently become the tightest SLA and flood the
    // overdue list; it must not silently become unbounded either. Routine is
    // the one existing choice that is safe on both counts.
    const garbage = loopState({ ...base, urgency: 'asap!!', sentAt: daysAgo(REPORT_SLA_DAYS.routine + 1) }, NOW);
    expect(garbage.overdue).toBe(true);
    const notYet = loopState({ ...base, urgency: 'asap!!', sentAt: daysAgo(REPORT_SLA_DAYS.stat + 1) }, NOW);
    expect(notYet.overdue).toBe(false);
  });
});

describe('loopState — awaiting-review SLA', () => {
  it('is not overdue at the boundary, overdue just past it', () => {
    const atBoundary = loopState({ ...base, reportReceivedAt: daysAgo(REVIEW_SLA_DAYS) }, NOW);
    expect(atBoundary.overdue).toBe(false);
    const pastBoundary = loopState({ ...base, reportReceivedAt: daysAgo(REVIEW_SLA_DAYS + 1) }, NOW);
    expect(pastBoundary.overdue).toBe(true);
  });

  it('uses the review SLA even for a routine referral, because a report has actually arrived', () => {
    // The report SLA (30 days for routine) does not apply here — a report
    // sitting unread is a different, tighter kind of overdue than one that
    // simply has not come back yet.
    const state = loopState(
      { ...base, urgency: 'routine', reportReceivedAt: daysAgo(REVIEW_SLA_DAYS + 1) },
      NOW,
    );
    expect(state.overdue).toBe(true);
  });
});

describe('loopState — not-sent', () => {
  it('is not overdue at the boundary, overdue just past it', () => {
    const atBoundary = loopState({ ...base, sentAt: null, createdAt: daysAgo(NOT_SENT_SLA_DAYS) }, NOW);
    expect(atBoundary.stage).toBe('not-sent');
    expect(atBoundary.overdue).toBe(false);
    const pastBoundary = loopState({ ...base, sentAt: null, createdAt: daysAgo(NOT_SENT_SLA_DAYS + 1) }, NOW);
    expect(pastBoundary.overdue).toBe(true);
  });
});

describe('loopState — clock accepts both Date and ISO string', () => {
  it('gives the same answer either way', () => {
    const iso = loopState({ ...base, sentAt: daysAgo(5) }, NOW);
    const date = loopState({ ...base, sentAt: new Date(daysAgo(5)) }, NOW);
    expect(iso).toEqual(date);
  });
});

describe('loopBadge', () => {
  it('names the stage plainly when nothing is overdue', () => {
    expect(loopBadge(loopState({ ...base, sentAt: daysAgo(1) }, NOW))).toEqual({
      label: 'Awaiting report',
      tone: 'muted',
    });
    expect(loopBadge({ stage: 'closed', daysWaiting: null, overdue: false })).toEqual({
      label: 'Closed',
      tone: 'success',
    });
    expect(loopBadge({ stage: 'cancelled', daysWaiting: null, overdue: false })).toEqual({
      label: 'Cancelled',
      tone: 'muted',
    });
  });

  it('names the day count and escalates the colour once overdue', () => {
    const overdueReport = loopState({ ...base, urgency: 'urgent', sentAt: daysAgo(10) }, NOW);
    expect(loopBadge(overdueReport)).toEqual({ label: 'Overdue 10d', tone: 'destructive' });

    const unreadReport = loopState({ ...base, reportReceivedAt: daysAgo(5) }, NOW);
    expect(loopBadge(unreadReport)).toEqual({ label: 'Report unread 5d', tone: 'destructive' });
  });

  it('flags a report as awaiting review before it is overdue, not only after', () => {
    const fresh = loopState({ ...base, reportReceivedAt: daysAgo(1) }, NOW);
    expect(loopBadge(fresh)).toEqual({ label: 'Awaiting review', tone: 'warning' });
  });
});
