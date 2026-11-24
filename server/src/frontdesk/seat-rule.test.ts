import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { staffSeatState } from './seat-rule.js';

const now = new Date('2026-11-24T15:00:00.000Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
const seat = (status: string | null, seats = 2, seatNumber = 1, periodStart: Date | null = daysAgo(3)) =>
  staffSeatState({
    subscription: status ? { status, seats, currentPeriodStart: periodStart } : null,
    seatNumber,
    pastDueGraceDays: 7,
    now,
  });

describe('an office staff seat', () => {
  it('is covered when the practice pays for it and the member is inside the seats', () => {
    assert.deepEqual(seat('active', 2, 1), { state: 'covered', covered: true, paymentDueBy: null });
    assert.deepEqual(seat('active', 2, 2), { state: 'covered', covered: true, paymentDueBy: null });
  });

  it('is not covered past the number of seats, whatever the payment', () => {
    assert.deepEqual(seat('active', 2, 3), { state: 'over_seats', covered: false, paymentDueBy: null });
    assert.equal(seat('past_due', 1, 2).state, 'over_seats');
    // A member with no place in line (not staff, or inactive) holds no seat.
    assert.equal(seat('active', 2, 0).state, 'over_seats');
  });

  it('stays covered through a failed renewal for the grace period, and says until when', () => {
    assert.deepEqual(seat('past_due', 2, 1, daysAgo(3)), {
      state: 'payment_due',
      covered: true,
      paymentDueBy: new Date(daysAgo(3).getTime() + 7 * 86_400_000).toISOString(),
    });
    assert.deepEqual(seat('past_due', 2, 1, daysAgo(8)), { state: 'ended', covered: false, paymentDueBy: null });
    // A failed renewal with no period on record has no grace to count.
    assert.equal(seat('past_due', 2, 1, null).state, 'ended');
  });

  it('is not covered without staff seats, or once they have ended', () => {
    assert.equal(seat(null).state, 'no_plan');
    assert.equal(seat('incomplete').state, 'no_plan');
    assert.equal(seat('incomplete_expired').state, 'no_plan');
    for (const status of ['canceled', 'unpaid', 'paused']) assert.deepEqual(seat(status), { state: 'ended', covered: false, paymentDueBy: null });
  });

  it('turns the grace period off at zero days', () => {
    const off = staffSeatState({ subscription: { status: 'past_due', seats: 1, currentPeriodStart: daysAgo(1) }, seatNumber: 1, pastDueGraceDays: 0, now });
    assert.equal(off.state, 'ended');
  });
});
