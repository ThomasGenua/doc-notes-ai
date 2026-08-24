import { addDays, format } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

const DEFAULT_CLINIC_TIME_ZONE = 'America/Toronto';

function validTimeZone(value: string | undefined): string {
  if (!value) return DEFAULT_CLINIC_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: value }).format();
    return value;
  } catch {
    console.error(`Invalid VITE_CLINIC_TIME_ZONE "${value}"; using ${DEFAULT_CLINIC_TIME_ZONE}`);
    return DEFAULT_CLINIC_TIME_ZONE;
  }
}

export const CLINIC_TIME_ZONE = validTimeZone(import.meta.env.VITE_CLINIC_TIME_ZONE);

/** A calendar date plus wall-clock time interpreted in the clinic's zone. */
export function clinicDateTime(date: Date, hhmm: string): Date {
  return fromZonedTime(`${format(date, 'yyyy-MM-dd')}T${hhmm}:00`, CLINIC_TIME_ZONE);
}

/** UTC boundaries for one clinic-local calendar day, including DST days. */
export function clinicDayRange(date: Date): { start: Date; end: Date } {
  const start = clinicDateTime(date, '00:00');
  const end = clinicDateTime(addDays(date, 1), '00:00');
  return { start, end };
}

export function formatClinicTime(date: Date, pattern: string): string {
  return formatInTimeZone(date, CLINIC_TIME_ZONE, pattern);
}

export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** A Date carrying today's clinic calendar fields for date-picker state. */
export function clinicToday(now = new Date()): Date {
  const key = formatInTimeZone(now, CLINIC_TIME_ZONE, 'yyyy-MM-dd');
  return new Date(`${key}T12:00:00`);
}
