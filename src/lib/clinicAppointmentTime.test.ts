import { describe, expect, it } from 'vitest';
import { clinicAppointmentTime, clinicDayRange, clinicToday, formatClinicTime, formatUiClinicTime, uiWeekdays } from './clinicTime';

describe('explicit clinic appointment times (also run under UTC and Tokyo devices)', () => {
  it('preserves clinic date and time across devices in winter and summer', () => {
    expect(clinicAppointmentTime(new Date(2026, 0, 15), '10:00').toISOString()).toBe('2026-01-15T15:00:00.000Z');
    expect(clinicAppointmentTime(new Date(2026, 6, 15), '10:00').toISOString()).toBe('2026-07-15T14:00:00.000Z');
    const lateVisit = new Date('2026-11-02T02:30:00Z');
    const day = clinicToday(lateVisit);
    expect([day.getFullYear(), day.getMonth(), day.getDate()]).toEqual([2026, 10, 1]);
    expect(clinicAppointmentTime(day, formatClinicTime(lateVisit, 'HH:mm')).toISOString()).toBe(lateVisit.toISOString());
  });
  it('rejects nonexistent spring times, ambiguous autumn times and malformed times', () => {
    expect(() => clinicAppointmentTime(new Date(2026, 2, 8), '02:30')).toThrow('Nonexistent');
    expect(() => clinicAppointmentTime(new Date(2026, 10, 1), '01:30')).toThrow('Ambiguous');
    for (const time of ['25:00', '10:90', '1:30', '']) expect(() => clinicAppointmentTime(new Date(2026, 0, 1), time)).toThrow();
    expect(clinicAppointmentTime(new Date(2026, 2, 8), '03:00').toISOString()).toBe('2026-03-08T07:00:00.000Z');
    expect(clinicAppointmentTime(new Date(2026, 10, 1), '02:00').toISOString()).toBe('2026-11-01T07:00:00.000Z');
  });
  it('uses 23-hour and 25-hour half-open day windows', () => {
    for (const [date, hours] of [[new Date(2026, 2, 8), 23], [new Date(2026, 10, 1), 25]] as const) {
      const { start, end } = clinicDayRange(date); expect((end.getTime() - start.getTime()) / 3_600_000).toBe(hours);
    }
  });
  it('localizes weekday and time display without changing the instant', () => {
    expect(uiWeekdays('fr')[0]).toMatch(/dim/); expect(uiWeekdays('ja')[0]).toContain('日');
    expect(formatUiClinicTime(new Date('2026-11-02T02:30:00Z'), 'fr')).toMatch(/21.*30/);
  });
});
