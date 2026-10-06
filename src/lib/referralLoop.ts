/**
 * Whether a referral's loop is actually closed, derived from what happened
 * rather than from the status a clinician last picked.
 *
 * `referrals.status` is a free-text field moved by hand through
 * pending -> sent -> scheduled -> completed. Nothing about picking "Completed"
 * from a dropdown proves a report ever came back, or that anyone read it — and
 * a referral a patient never attended looks identical on that screen to one
 * that is quietly fine. That is the gap this module closes: it reads the real
 * events (server-stamped `sent_at`, and `report_received_at` /
 * `acknowledged_at` entered by a person) and derives a stage a clinician can
 * actually act on.
 *
 * Deliberately: **marking status "completed" by hand does not, on its own,
 * close the loop.** If a referral is set to "completed" with no acknowledged
 * report, this still reports it as awaiting a report or awaiting review. That
 * is the previous workflow's exact failure mode — a status field standing in
 * for evidence — so the derivation does not trust it either.
 */

export type Urgency = 'routine' | 'urgent' | 'stat';

/** How long is too long with no report back, before anyone need be alarmed. */
export const REPORT_SLA_DAYS: Readonly<Record<Urgency, number>> = {
  stat: 2,
  urgent: 7,
  routine: 30,
};

/** A report that arrived and sat unread is the more urgent of the two silences. */
export const REVIEW_SLA_DAYS = 3;

/** A referral that has not even been sent yet is its own kind of dropped ball. */
export const NOT_SENT_SLA_DAYS = 14;

export interface ReferralLoopInput {
  /** Free text on the row; only 'cancelled' changes the derivation. */
  status: string;
  /** Anything other than a recognised urgency is treated as routine — the widest window, not the narrowest. */
  urgency: string;
  createdAt: string | Date;
  /** Stamped by the referrals_stamp_sent_at trigger when a person sets status to sent. */
  sentAt: string | Date | null;
  /** Set only when a fax provider accepts the transmission. Not set by Copy, Print or Download. */
  providerConfirmedAt?: string | Date | null;
  reportReceivedAt: string | Date | null;
  acknowledgedAt: string | Date | null;
}

export type LoopStage = 'closed' | 'cancelled' | 'awaiting-review' | 'awaiting-report' | 'not-sent';

export interface LoopState {
  stage: LoopStage;
  /** Days since the clock for this stage started. Null when the loop is closed or cancelled — there is nothing left to wait on. */
  daysWaiting: number | null;
  /** Whether daysWaiting has passed this stage's SLA. Always false once closed or cancelled. */
  overdue: boolean;
}

function toDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

function earliest(left: string | Date | null | undefined, right: string | Date | null | undefined): Date | null {
  const values = [left, right].filter((value): value is string | Date => value != null).map(toDate);
  if (!values.length) return null;
  return values.reduce((soonest, value) => value < soonest ? value : soonest);
}

/** Whole and fractional days between two instants, floored at zero for a clock reading that has not started ticking forward yet. */
function daysBetween(from: Date, to: Date): number {
  return Math.max(0, (to.getTime() - from.getTime()) / 86_400_000);
}

function reportSla(urgency: string): number {
  return REPORT_SLA_DAYS[urgency as Urgency] ?? REPORT_SLA_DAYS.routine;
}

/**
 * Derives the loop's current stage.
 *
 * Order matters and is deliberate: acknowledged beats everything (the loop is
 * closed regardless of what status says), a report beats "sent" (once a report
 * exists, the open question is whether it was read — not whether it was ever
 * transmitted), and "sent" beats "just created" (the clock that matters moves
 * to the more recent event).
 */
export function loopState(referral: ReferralLoopInput, now: Date = new Date()): LoopState {
  if (referral.status === 'cancelled') {
    return { stage: 'cancelled', daysWaiting: null, overdue: false };
  }
  if (referral.acknowledgedAt) {
    return { stage: 'closed', daysWaiting: null, overdue: false };
  }
  if (referral.reportReceivedAt) {
    const days = daysBetween(toDate(referral.reportReceivedAt), now);
    return { stage: 'awaiting-review', daysWaiting: days, overdue: days > REVIEW_SLA_DAYS };
  }
  const transmitted = earliest(referral.sentAt, referral.providerConfirmedAt);
  if (transmitted) {
    const days = daysBetween(transmitted, now);
    return { stage: 'awaiting-report', daysWaiting: days, overdue: days > reportSla(referral.urgency) };
  }
  const days = daysBetween(toDate(referral.createdAt), now);
  return { stage: 'not-sent', daysWaiting: days, overdue: days > NOT_SENT_SLA_DAYS };
}

export interface LoopBadge {
  label: string;
  tone: 'success' | 'warning' | 'destructive' | 'muted';
}

/** Words and a colour for the stage, so the view stays a thin renderer of this module's decisions. */
export function loopBadge(state: LoopState): LoopBadge {
  const days = state.daysWaiting !== null ? Math.floor(state.daysWaiting) : null;

  switch (state.stage) {
    case 'closed':
      return { label: 'Closed', tone: 'success' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'muted' };
    case 'awaiting-review':
      return state.overdue
        ? { label: `Report unread ${days}d`, tone: 'destructive' }
        : { label: 'Awaiting review', tone: 'warning' };
    case 'awaiting-report':
      return state.overdue
        ? { label: `Overdue ${days}d`, tone: 'destructive' }
        : { label: 'Awaiting report', tone: 'muted' };
    case 'not-sent':
      return state.overdue
        ? { label: `Not sent, ${days}d`, tone: 'destructive' }
        : { label: 'Not yet sent', tone: 'muted' };
  }
}
