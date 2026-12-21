import { describe, expect, it } from 'vitest';
import type { FrontDeskVisit } from '@/lib/api/client';
import { DESK_ACTION_STATUS, deskActions, deskClosed, nextFreeTime, shiftDay, staffSeatsState, suggestedStaffSeats, visitsByClinician } from './officeStaff';

const seats = (status: string | null, count = 2, used = 1) => ({
  seatsUsed: used,
  subscription: status ? { status, seats: count, current_period_end: null, cancel_at_period_end: false } : null,
});

describe('office staff seats, for the practice owner', () => {
  it('says what is bought and who it covers', () => {
    expect(staffSeatsState(seats('active', 2, 1))).toEqual({ kind: 'covered', seats: 2, used: 1, free: 1 });
    expect(staffSeatsState(seats('past_due', 1, 3))).toEqual({ kind: 'over', seats: 1, used: 3, uncovered: 2 });
  });

  it('offers to buy when there are none, or they have ended', () => {
    expect(staffSeatsState(undefined)).toEqual({ kind: 'none' });
    expect(staffSeatsState(seats(null))).toEqual({ kind: 'none' });
    expect(staffSeatsState(seats('incomplete'))).toEqual({ kind: 'none' });
    expect(staffSeatsState(seats('canceled'))).toEqual({ kind: 'ended' });
  });

  it('starts checkout at the staff the practice has, at least one', () => {
    expect(suggestedStaffSeats(seats(null, 0, 3))).toBe(3);
    expect(suggestedStaffSeats(seats(null, 0, 0))).toBe(1);
    expect(suggestedStaffSeats(undefined)).toBe(1);
  });
});

describe('what the front desk may do with a visit', () => {
  it('confirms, checks in, moves or closes a visit that has not started', () => {
    expect(deskActions('scheduled')).toEqual(['confirm', 'check-in', 'move', 'no-show', 'cancel']);
    expect(deskActions('confirmed')).toEqual(['check-in', 'move', 'no-show', 'cancel']);
  });

  it('leaves a started visit to the clinician, except a patient who leaves before being seen', () => {
    expect(deskActions('checked-in')).toEqual(['cancel']);
    for (const status of ['in-room', 'with-provider', 'checkout', 'completed', 'cancelled', 'no-show']) expect(deskActions(status)).toEqual([]);
  });

  it('does not check in, or mark a no-show, on a day that has not come', () => {
    const nextWeek = { day: '2026-12-28', today: '2026-12-21', due: false };
    expect(deskActions('scheduled', nextWeek)).toEqual(['confirm', 'move', 'cancel']);
    expect(deskActions('confirmed', nextWeek)).toEqual(['move', 'cancel']);
  });

  it('checks in a patient who is early, and marks a no-show only once their time has come', () => {
    expect(deskActions('confirmed', { day: '2026-12-21', today: '2026-12-21', due: false })).toEqual(['check-in', 'move', 'cancel']);
    expect(deskActions('confirmed', { day: '2026-12-21', today: '2026-12-21', due: true })).toEqual(['check-in', 'move', 'no-show', 'cancel']);
    // Yesterday's list can still be closed out.
    expect(deskActions('scheduled', { day: '2026-12-20', today: '2026-12-21', due: true })).toEqual(deskActions('scheduled'));
  });

  it('sets the status the server accepts for each action', () => {
    expect(DESK_ACTION_STATUS).toEqual({ confirm: 'confirmed', 'check-in': 'checked-in', 'no-show': 'no-show', cancel: 'cancelled' });
  });
});

describe('the day sheet', () => {
  const visit = (id: string, clinicianId: string, scheduledAt: string): FrontDeskVisit => ({
    id, clinicianId, scheduledAt, patientId: null, patientName: id, durationMinutes: 15, appointmentType: 'follow-up', status: 'scheduled',
  });

  it('groups visits under each clinician in time order, and keeps a clinician with none', () => {
    const grouped = visitsByClinician(
      [visit('b', 'dr-1', '2026-11-25T15:00:00.000Z'), visit('a', 'dr-1', '2026-11-25T14:00:00.000Z'), visit('c', 'dr-9', '2026-11-25T14:00:00.000Z')],
      [{ id: 'dr-1' }, { id: 'dr-2' }],
    );
    expect(grouped.map((g) => [g.clinician.id, g.visits.map((v) => v.id)])).toEqual([['dr-1', ['a', 'b']], ['dr-2', []]]);
  });

  it('steps a day forward and back across months and years', () => {
    expect(shiftDay('2026-11-30', 1)).toBe('2026-12-01');
    expect(shiftDay('2027-01-01', -1)).toBe('2026-12-31');
    expect(shiftDay('2028-02-28', 1)).toBe('2028-02-29');
  });
});

describe('the time a booking starts out at', () => {
  // 08:00 in the clinic (Toronto, UTC-5 in December).
  const early = new Date('2026-12-21T13:00:00.000Z');
  const visit = (utc: string, durationMinutes = 15, status = 'scheduled', clinicianId = 'dr-1'): FrontDeskVisit => ({
    id: utc, clinicianId, patientId: null, patientName: 'x', scheduledAt: `2026-12-22T${utc}:00.000Z`, durationMinutes, appointmentType: 'follow-up', status,
  });
  const from = (visits: FrontDeskVisit[], duration = 15) => nextFreeTime(visits, 'dr-1', '2026-12-22', duration, early);

  it('is nine in the morning on an empty day', () => {
    expect(from([])).toBe('09:00');
  });

  it('is the first gap long enough for the visit, whatever order the visits came in', () => {
    const visits = [visit('14:30', 20), visit('14:00')];
    expect(from(visits)).toBe('09:15');
    expect(from(visits, 30)).toBe('09:50');
    expect(from([visit('14:00', 12)])).toBe('09:15');
  });

  it('is not held up by a visit that will not happen, or by another clinician’s', () => {
    expect(from([visit('14:00', 60, 'cancelled'), visit('14:00', 60, 'no-show'), visit('14:00', 60, 'scheduled', 'dr-2')])).toBe('09:00');
    expect(from([visit('14:00', 60, 'completed')])).toBe('10:00');
  });

  it('is not in the past when the day is today, and stays inside the day', () => {
    expect(nextFreeTime([], 'dr-1', '2026-12-21', 15, new Date('2026-12-21T15:07:00.000Z'))).toBe('10:10');
    // 23:58 at the clinic.
    expect(nextFreeTime([], 'dr-1', '2026-12-21', 15, new Date('2026-12-22T04:58:00.000Z'))).toBe('23:55');
  });
});

describe('a refusal that closes the desk', () => {
  it('is one about the account, not about the visit asked for', () => {
    for (const code of ['not_practice_staff', 'staff_seat_required', 'two_factor_required']) expect(deskClosed({ code }), code).toBe(true);
    for (const status of [401, 402, 403]) expect(deskClosed({ status }), String(status)).toBe(true);
    for (const code of ['visit_overlaps', 'visit_started', 'clinician_not_shared']) expect(deskClosed({ code, status: 409 }), code).toBe(false);
    expect(deskClosed({ status: 500 })).toBe(false);
    expect(deskClosed(null)).toBe(false);
  });
});
