import { describe, expect, it } from 'vitest';
import { ageFromCalendarDate, asLocalCalendarDate, parseCalendarDate, toCalendarDate } from './calendarDate';
import { format } from 'date-fns';

// vitest.config sets TZ=America/Toronto: west of Greenwich, where a date-only
// string parsed as UTC shows the evening before.
describe('calendar dates in the clinic’s time zone', () => {
  it('runs in Toronto, or none of the rest proves anything', () => {
    expect(new Date('2026-01-15T12:00:00Z').getTimezoneOffset()).toBe(300);
  });

  it('shows the stored day, where new Date(string) shows the day before', () => {
    // The defect: this is what every screen did with a date of birth.
    expect(format(new Date('1962-04-11'), 'yyyy-MM-dd')).toBe('1962-04-10');
    expect(format(parseCalendarDate('1962-04-11')!, 'yyyy-MM-dd')).toBe('1962-04-11');
  });

  it('reads an old-style timestamp as the day it was stored for', () => {
    expect(toCalendarDate(parseCalendarDate('1962-04-11T00:00:00.000Z')!)).toBe('1962-04-11');
  });

  it('round-trips a day through a Date and back without moving it', () => {
    for (const day of ['1962-04-11', '2026-03-08', '2026-11-01', '2000-02-29', '2026-12-31', '2027-01-01']) {
      expect(toCalendarDate(parseCalendarDate(day)!)).toBe(day);
    }
  });

  it('round-trips across the spring and autumn clock changes', () => {
    // 2026-03-08 has 23 hours and 2026-11-01 has 25 in Toronto.
    expect(toCalendarDate(parseCalendarDate('2026-03-08')!)).toBe('2026-03-08');
    expect(toCalendarDate(new Date(2026, 10, 1, 23, 59))).toBe('2026-11-01');
  });

  it('writes a Date’s local day, not its UTC day', () => {
    // 9 p.m. on the 10th in Toronto is already the 11th in UTC.
    const evening = new Date(2026, 3, 10, 21, 0);
    expect(evening.toISOString().slice(0, 10)).toBe('2026-04-11');
    expect(toCalendarDate(evening)).toBe('2026-04-10');
  });

  it('refuses what is not a real day', () => {
    expect(parseCalendarDate('2026-02-30')).toBeNull();
    expect(parseCalendarDate('2026-13-01')).toBeNull();
    expect(parseCalendarDate('04/11/1962')).toBeNull();
    expect(parseCalendarDate('')).toBeNull();
    expect(parseCalendarDate(null)).toBeNull();
    expect(parseCalendarDate(undefined)).toBeNull();
    expect(parseCalendarDate('2023-02-29')).toBeNull();
    expect(parseCalendarDate('2024-02-29')).not.toBeNull();
  });

  it('turns a string or a local Date into a local-midnight Date', () => {
    const fromString = asLocalCalendarDate('2026-04-11')!;
    expect([fromString.getFullYear(), fromString.getMonth(), fromString.getDate(), fromString.getHours()]).toEqual([2026, 3, 11, 0]);
    const fromDate = asLocalCalendarDate(new Date(2026, 3, 11, 15, 30))!;
    expect([fromDate.getDate(), fromDate.getHours(), fromDate.getMinutes()]).toEqual([11, 0, 0]);
    expect(asLocalCalendarDate(null)).toBeNull();
    expect(asLocalCalendarDate(new Date('nonsense'))).toBeNull();
  });

  describe('age', () => {
    const today = new Date(2026, 3, 11, 9, 0); // 11 April 2026
    it('counts the birthday on the day', () => {
      expect(ageFromCalendarDate('1962-04-11', today)).toBe(64);
      expect(ageFromCalendarDate('1962-04-12', today)).toBe(63);
      expect(ageFromCalendarDate('1962-04-10', today)).toBe(64);
    });

    it('does not lose a year to the time zone on the birthday', () => {
      // A UTC parse of the DOB would make this person a day younger and, on
      // the day before a birthday, a year off.
      const dayBefore = new Date(2026, 3, 10, 22, 0);
      expect(ageFromCalendarDate('1962-04-11', dayBefore)).toBe(63);
    });

    it('handles a leap-day birthday', () => {
      expect(ageFromCalendarDate('2000-02-29', new Date(2026, 1, 28))).toBe(25);
      expect(ageFromCalendarDate('2000-02-29', new Date(2026, 2, 1))).toBe(26);
    });

    it('is null without a DOB, and for one in the future', () => {
      expect(ageFromCalendarDate(null, today)).toBeNull();
      expect(ageFromCalendarDate('2030-01-01', today)).toBeNull();
    });
  });
});
