import { describe, expect, it } from 'vitest';
import {
  clinicDateTime,
  clinicDayRange,
  formatClinicTime,
  formatDocumentCalendarDate,
  formatDocumentDate,
} from './clinicTime';

describe('clinic timezone', () => {
  it('stores a clinic wall-clock time as the correct UTC instant', () => {
    const winter = clinicDateTime(new Date(2026, 0, 15), '10:00');
    const summer = clinicDateTime(new Date(2026, 6, 15), '10:00');
    expect(winter.toISOString()).toBe('2026-01-15T15:00:00.000Z');
    expect(summer.toISOString()).toBe('2026-07-15T14:00:00.000Z');
    expect(formatClinicTime(summer, 'h:mm a')).toBe('10:00 AM');
  });

  it('uses local-midnight boundaries across a daylight-saving transition', () => {
    const { start, end } = clinicDayRange(new Date(2026, 2, 8));
    expect((end.getTime() - start.getTime()) / 3_600_000).toBe(23);
  });
});

describe('dates on documents that leave the clinic', () => {
  it('spells the month, because a numeric date here has two readings a month apart', () => {
    const ambiguous = new Date('2026-03-04T17:00:00Z');
    const rendered = formatDocumentDate(ambiguous);
    expect(rendered).toBe('March 4, 2026');
    // The point of the change: no reader has to know which convention was used.
    expect(rendered).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
  });

  /**
   * These pin the distinction that made the first version of this change
   * wrong. A visit time is an instant and belongs in the clinic's zone; a date
   * of birth is a calendar date with no zone at all, and putting it through
   * the same conversion moves it a day earlier while looking like a fix.
   */
  it('does not shift a date of birth to the day before', () => {
    // 'YYYY-MM-DD' parses as UTC midnight, which is the previous evening in
    // every Canadian timezone. This is the bug the clinic-zone helper would
    // have preserved.
    expect(formatDocumentCalendarDate(new Date('1980-03-04'))).toBe('March 4, 1980');
    expect(formatDocumentDate(new Date('1980-03-04'))).toBe('March 3, 1980');
  });

  it('reads a Date held at local midnight, as parseCalendarDate builds them, by its local day', () => {
    // Toronto local midnight is 04:00 or 05:00 UTC: the same day either way,
    // but a zone east of Greenwich would put it on the day before in UTC.
    expect(formatDocumentCalendarDate(new Date(1980, 2, 4))).toBe('March 4, 1980');
    expect(formatDocumentCalendarDate(new Date(2026, 6, 1))).toBe('July 1, 2026');
    expect(formatDocumentCalendarDate(new Date(2026, 11, 31, 23, 30))).toBe('December 31, 2026');
  });

  it('takes a calendar date straight from its stored string', () => {
    expect(formatDocumentCalendarDate('1980-03-04')).toBe('March 4, 1980');
    expect(formatDocumentCalendarDate('2026-12-31')).toBe('December 31, 2026');
  });

  it('prints the clinic-day of a late appointment, not the browser-day', () => {
    // 21:30 in Toronto on 4 March is already 02:30 UTC on 5 March. Formatting
    // this in UTC — or in any zone east of the clinic — dates every evening
    // visit a day late on the summary the patient takes home.
    const eveningVisit = new Date('2026-03-05T02:30:00Z');
    expect(formatDocumentDate(eveningVisit)).toBe('March 4, 2026');
  });
});
