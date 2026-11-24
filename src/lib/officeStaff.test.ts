import { describe, expect, it } from 'vitest';
import type { FrontDeskVisit } from '@/lib/api/client';
import { DESK_ACTION_STATUS, deskActions, shiftDay, staffSeatsState, suggestedStaffSeats, visitsByClinician } from './officeStaff';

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
