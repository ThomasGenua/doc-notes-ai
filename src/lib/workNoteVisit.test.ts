import { describe, expect, it } from 'vitest';
import { clinicDayOfNote } from './workNoteVisit';

describe('clinicDayOfNote', () => {
  it('uses the clinic day, including a late UTC instant that is still the previous evening in Toronto', () => {
    // 02:30 UTC on 3 October 2026 is 22:30 the evening before in Toronto (EDT, UTC−4).
    expect(clinicDayOfNote('2026-10-03T02:30:00.000Z')).toBe('2026-10-02');
    expect(clinicDayOfNote(new Date('2026-10-03T04:30:00.000Z'))).toBe('2026-10-03');
  });

  it('returns nothing when there is no usable instant', () => {
    expect(clinicDayOfNote(null)).toBe('');
    expect(clinicDayOfNote('not-a-date')).toBe('');
  });
});
