import { describe, expect, it } from 'vitest';
import { clinicDateTime, clinicDayRange, formatClinicTime } from './clinicTime';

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
