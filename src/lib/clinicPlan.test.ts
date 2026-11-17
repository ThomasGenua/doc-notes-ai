import { describe, expect, it } from 'vitest';
import { clinicSeatState, invitationNeedsSeat, suggestedSeats } from './clinicPlan';

const plan = (status: string, seats: number) => ({ status, seats, current_period_end: null, cancel_at_period_end: false });

describe('clinic plan seats', () => {
  it('counts free seats and clinicians left uncovered', () => {
    expect(clinicSeatState({ seatsUsed: 2, subscription: plan('active', 3) })).toEqual({ kind: 'covered', seats: 3, used: 2, free: 1 });
    expect(clinicSeatState({ seatsUsed: 5, subscription: plan('active', 3) })).toEqual({ kind: 'over', seats: 3, used: 5, uncovered: 2 });
  });

  it('treats a plan behind on payment as still the clinic plan, and an ended one as ended', () => {
    expect(clinicSeatState({ seatsUsed: 1, subscription: plan('past_due', 1) }).kind).toBe('covered');
    expect(clinicSeatState({ seatsUsed: 1, subscription: plan('canceled', 1) }).kind).toBe('ended');
    expect(clinicSeatState({ seatsUsed: 1, subscription: plan('incomplete', 1) }).kind).toBe('none');
    expect(clinicSeatState({ seatsUsed: 1, subscription: null }).kind).toBe('none');
  });

  it('starts checkout with the clinicians the practice has, at least one', () => {
    expect(suggestedSeats({ seatsUsed: 0 })).toBe(1);
    expect(suggestedSeats({ seatsUsed: 4 })).toBe(4);
  });

  it('warns before inviting a clinician past the seats paid for, never for staff or without a plan', () => {
    expect(invitationNeedsSeat({ seatsUsed: 3, subscription: plan('active', 3) }, 'provider')).toBe(true);
    expect(invitationNeedsSeat({ seatsUsed: 3, subscription: plan('active', 3) }, 'staff')).toBe(false);
    expect(invitationNeedsSeat({ seatsUsed: 2, subscription: plan('active', 3) }, 'admin')).toBe(false);
    expect(invitationNeedsSeat({ seatsUsed: 9, subscription: null }, 'provider')).toBe(false);
  });
});
