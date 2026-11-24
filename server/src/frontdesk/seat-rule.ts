import { isPaidSubscriptionStatus } from '../billing/plans.js';

/**
 * Whether an office staff member's seat is covered, decided from the practice's
 * staff subscription and the member's place in line. Reads nothing.
 *
 * The payment rule is the one every plan follows (billing/access-rule.ts): a
 * paid subscription, or a failed renewal inside the grace period. Every active
 * member whose role is staff takes a seat in the order they joined, and the
 * first `seats` of them are covered: adding a member never takes a seat away
 * from someone already covered.
 *
 *   covered      paid, and inside the number of seats.
 *   payment_due  the renewal failed and the grace period has not run out: still
 *                covered. The date is the owner's to act on.
 *   over_seats   the practice pays for fewer seats than it has staff.
 *   no_plan      the practice has no staff seats: never bought, or a checkout
 *                that was opened and not paid.
 *   ended        cancelled, unpaid, paused, or past due beyond the grace period.
 */
export type StaffSeatState = 'covered' | 'payment_due' | 'over_seats' | 'no_plan' | 'ended';

export interface StaffSeatFacts {
  subscription: { status: string; seats: number; currentPeriodStart: Date | null } | null;
  /** 1 for the staff member who joined first. */
  seatNumber: number;
  pastDueGraceDays: number;
  now: Date;
}

const DAY_MS = 86_400_000;
/** A checkout that was opened and never paid for is not a subscription. */
const NEVER_ESTABLISHED = new Set(['incomplete', 'incomplete_expired']);

export function staffSeatState(facts: StaffSeatFacts): { state: StaffSeatState; covered: boolean; paymentDueBy: string | null } {
  const plan = facts.subscription;
  const outcome = (state: StaffSeatState, paymentDueBy: string | null = null) => ({
    state,
    covered: state === 'covered' || state === 'payment_due',
    paymentDueBy,
  });
  if (!plan || NEVER_ESTABLISHED.has(plan.status)) return outcome('no_plan');
  const withinSeats = facts.seatNumber >= 1 && facts.seatNumber <= plan.seats;
  if (isPaidSubscriptionStatus(plan.status)) return outcome(withinSeats ? 'covered' : 'over_seats');
  if (plan.status === 'past_due' && plan.currentPeriodStart && facts.pastDueGraceDays > 0) {
    const dueBy = new Date(plan.currentPeriodStart.getTime() + facts.pastDueGraceDays * DAY_MS);
    if (facts.now.getTime() < dueBy.getTime()) {
      return withinSeats ? outcome('payment_due', dueBy.toISOString()) : outcome('over_seats');
    }
  }
  return outcome('ended');
}
