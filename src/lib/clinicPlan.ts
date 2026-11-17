import type { ClinicPracticeBilling } from '@/lib/api/client';

/**
 * What a practice's clinic plan covers, as the Subscription screen and the
 * invitation form say it. The server decides who holds a seat
 * (server/src/billing/access.ts, CLINIC_SEAT_JOIN): every active member who is
 * not staff takes one, the owner first, then in the order they joined.
 */
export type ClinicSeatState =
  | { kind: 'none' }
  | { kind: 'ended' }
  | { kind: 'covered'; seats: number; used: number; free: number }
  | { kind: 'over'; seats: number; used: number; uncovered: number };

/** States in which the clinic plan exists and is managed in Stripe's portal, not bought again. */
const ESTABLISHED = new Set(['active', 'past_due', 'unpaid', 'paused']);

export function clinicSeatState(practice: Pick<ClinicPracticeBilling, 'seatsUsed' | 'subscription'>): ClinicSeatState {
  const plan = practice.subscription;
  if (!plan) return { kind: 'none' };
  if (!ESTABLISHED.has(plan.status)) return plan.status === 'canceled' ? { kind: 'ended' } : { kind: 'none' };
  const used = Math.max(0, practice.seatsUsed);
  return used > plan.seats
    ? { kind: 'over', seats: plan.seats, used, uncovered: used - plan.seats }
    : { kind: 'covered', seats: plan.seats, used, free: plan.seats - used };
}

/** Seats to start checkout with: the clinicians the practice has now, at least one. */
export function suggestedSeats(practice: Pick<ClinicPracticeBilling, 'seatsUsed'>): number {
  return Math.min(500, Math.max(1, practice.seatsUsed));
}

/**
 * Whether inviting one more clinician (not staff) would go past the seats the
 * clinic pays for. False when there is no clinic plan: the invitee then keeps
 * their own plan or free notes, as before.
 */
export function invitationNeedsSeat(practice: Pick<ClinicPracticeBilling, 'seatsUsed' | 'subscription'>, role: string): boolean {
  if (role === 'staff') return false;
  const state = clinicSeatState(practice);
  return state.kind === 'over' || (state.kind === 'covered' && state.free === 0);
}
