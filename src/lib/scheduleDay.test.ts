import { describe, expect, it } from 'vitest';
import {
  canCancelVisit,
  canMarkNoShow,
  classifyScheduleRefusal,
  isNotCheckedIn,
  patientChangeLocked,
  refusalNeedsRefresh,
  scheduleCounts,
  scheduleRefusalMessage,
  visitHasStarted,
} from './scheduleDay';
import { inEnglish } from './uiMessages';

describe('what a refused write means', () => {
  it('tells an overlap from an impossible status change and from a visit that moved', () => {
    expect(classifyScheduleRefusal({ code: '23P01', status: 409 })).toBe('overlap');
    expect(classifyScheduleRefusal({ code: '23514', status: 400 })).toBe('invalid-transition');
    expect(classifyScheduleRefusal({ code: '40001', status: 409 })).toBe('state-changed');
    expect(classifyScheduleRefusal({ code: '55000', status: 409 })).toBe('state-changed');
  });

  it('does not call every 409 an overlap', () => {
    // The dialog did: any 409 said "this time overlaps", including a
    // uniqueness violation and a visit that was changed in another tab.
    expect(classifyScheduleRefusal({ code: '23505', status: 409 })).toBe('other');
    expect(classifyScheduleRefusal({ status: 409, message: 'Request failed (409)' })).toBe('other');
  });

  it('still reads an overlap from a response that carries no code', () => {
    expect(
      classifyScheduleRefusal({ status: 409, message: 'That time overlaps another active appointment' }),
    ).toBe('overlap');
  });

  it('treats no error, or an unrelated one, as other', () => {
    expect(classifyScheduleRefusal(null)).toBe('other');
    expect(classifyScheduleRefusal(undefined)).toBe('other');
    expect(classifyScheduleRefusal({ message: 'boom' })).toBe('other');
  });

  it('asks for a refresh only when the screen was showing the visit as it no longer is', () => {
    expect(refusalNeedsRefresh('invalid-transition')).toBe(true);
    expect(refusalNeedsRefresh('state-changed')).toBe(true);
    expect(refusalNeedsRefresh('overlap')).toBe(false);
    expect(refusalNeedsRefresh('other')).toBe(false);
  });

  it('has a specific sentence for each, and a per-action one for the rest', () => {
    const say = (kind: Parameters<typeof scheduleRefusalMessage>[0], action: Parameters<typeof scheduleRefusalMessage>[1]) =>
      scheduleRefusalMessage(kind, action, inEnglish);
    expect(say('overlap', 'check-in')).toMatch(/overlaps another appointment/);
    expect(say('invalid-transition', 'status')).toMatch(/not allowed for a visit in this status/);
    expect(say('state-changed', 'start')).toMatch(/changed elsewhere/);
    expect(say('other', 'check-in')).toBe('Failed to check in patient.');
    expect(say('other', 'start')).toBe('Could not start the encounter.');
    expect(say('other', 'status')).toBe('Could not change the appointment status.');
    expect(say('other', 'cancel')).toBe('Failed to cancel appointment');
    expect(say('other', 'no-show')).toBe('Could not record the no-show.');
    expect(say('other', 'book')).toBe('Failed to book appointment');
    expect(say('other', 'save')).toBe('Failed to reschedule appointment');
  });
});

describe('what may still be done to a visit', () => {
  it('offers cancel only where the status rules allow it', () => {
    for (const status of ['scheduled', 'confirmed', 'checked-in', 'in-room', 'with-provider', 'checkout']) {
      expect(canCancelVisit(status), status).toBe(true);
    }
    // These always failed with "invalid appointment status transition".
    for (const status of ['completed', 'no-show', 'cancelled']) {
      expect(canCancelVisit(status), status).toBe(false);
    }
  });

  const past = new Date('2026-09-29T13:00:00Z');
  const now = new Date('2026-09-29T15:00:00Z');
  const future = new Date('2026-09-29T20:00:00Z');

  it('offers a no-show only for a booked visit whose start has passed', () => {
    expect(canMarkNoShow({ status: 'scheduled', scheduledAt: past }, now)).toBe(true);
    expect(canMarkNoShow({ status: 'confirmed', scheduledAt: past }, now)).toBe(true);
    expect(canMarkNoShow({ status: 'scheduled', scheduledAt: future }, now)).toBe(false);
    expect(canMarkNoShow({ status: 'checked-in', scheduledAt: past }, now)).toBe(false);
    expect(canMarkNoShow({ status: 'completed', scheduledAt: past }, now)).toBe(false);
    expect(canMarkNoShow({ status: 'no-show', scheduledAt: past }, now)).toBe(false);
  });

  it('treats the start instant itself as passed', () => {
    expect(isNotCheckedIn({ status: 'scheduled', scheduledAt: now }, now)).toBe(true);
  });

  it('locks the patient once the visit has started or anything is filed against it', () => {
    expect(visitHasStarted('scheduled')).toBe(false);
    expect(visitHasStarted('checked-in')).toBe(true);
    expect(visitHasStarted('completed')).toBe(true);
    expect(visitHasStarted('scheduled', new Date())).toBe(true);
    expect(patientChangeLocked({ status: 'scheduled' }, false)).toBe(false);
    expect(patientChangeLocked({ status: 'scheduled' }, true)).toBe(true);
    expect(patientChangeLocked({ status: 'with-provider' }, false)).toBe(true);
    expect(patientChangeLocked({ status: 'no-show' }, false)).toBe(false);
    expect(patientChangeLocked({ status: 'cancelled' }, false)).toBe(false);
  });

  it('stays locked until it has been read whether anything is filed', () => {
    expect(patientChangeLocked({ status: 'scheduled' }, null)).toBe(true);
  });
});

describe('counting the day', () => {
  const now = new Date('2026-09-29T15:00:00Z');
  const at = (hoursFromNow: number) => new Date(now.getTime() + hoursFromNow * 3_600_000);

  it('counts a booked visit as upcoming only while its start is ahead', () => {
    const counts = scheduleCounts(
      [
        { status: 'scheduled', scheduledAt: at(-3) },
        { status: 'confirmed', scheduledAt: at(-1) },
        { status: 'scheduled', scheduledAt: at(1) },
        { status: 'confirmed', scheduledAt: at(4) },
        { status: 'checked-in', scheduledAt: at(-1) },
        { status: 'completed', scheduledAt: at(-5) },
        { status: 'no-show', scheduledAt: at(-4) },
      ],
      now,
    );
    expect(counts).toEqual({ total: 7, checkedIn: 1, upcoming: 2, notCheckedIn: 2, completed: 1 });
  });

  it('moves a visit from upcoming to not checked in as the clock passes its start', () => {
    const visits = [{ status: 'scheduled', scheduledAt: at(0.5) }];
    expect(scheduleCounts(visits, now)).toMatchObject({ upcoming: 1, notCheckedIn: 0 });
    expect(scheduleCounts(visits, at(1))).toMatchObject({ upcoming: 0, notCheckedIn: 1 });
  });

  it('counts a whole past day as not checked in rather than upcoming', () => {
    const counts = scheduleCounts(
      [{ status: 'scheduled', scheduledAt: new Date('2026-09-01T14:00:00Z') }],
      now,
    );
    expect(counts).toMatchObject({ upcoming: 0, notCheckedIn: 1 });
  });
});
