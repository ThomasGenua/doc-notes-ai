import { addDays, format } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { toCalendarDate } from './calendarDate';
import type { Language } from './uiLanguage';

const DEFAULT_CLINIC_TIME_ZONE = 'America/Toronto';
const UI_DATE_LOCALES: Record<Language, string> = {
  en: 'en-CA',
  es: 'es',
  fr: 'fr-CA',
  'pt-BR': 'pt-BR',
  'zh-Hans': 'zh-Hans',
  ja: 'ja',
  it: 'it',
};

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

/** Booking must not silently move nonexistent times or choose one of two DST times. */
export function clinicAppointmentTime(date: Date, hhmm: string): Date {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) throw new RangeError('Invalid appointment time');
  const key = `${format(date, 'yyyy-MM-dd')} ${hhmm}`;
  const instant = clinicDateTime(date, hhmm);
  if (formatClinicTime(instant, 'yyyy-MM-dd HH:mm') !== key) throw new RangeError('Nonexistent appointment time');
  // Modern civil-time transitions include 30-minute and two-hour changes.
  for (const minutes of [-120, -90, -60, -30, 30, 60, 90, 120]) {
    if (formatClinicTime(new Date(instant.getTime() + minutes * 60_000), 'yyyy-MM-dd HH:mm') === key) {
      throw new RangeError('Ambiguous appointment time');
    }
  }
  return instant;
}

export function formatUiClinicTime(instant: Date, language: Language): string {
  return new Intl.DateTimeFormat(UI_DATE_LOCALES[language], {
    hour: 'numeric', minute: '2-digit', timeZone: CLINIC_TIME_ZONE,
  }).format(instant);
}

/** "Tue, Nov 17, 9:30 a.m." style, in the clinic's zone. */
export function formatUiClinicDayTime(instant: Date, language: Language): string {
  return new Intl.DateTimeFormat(UI_DATE_LOCALES[language], {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: CLINIC_TIME_ZONE,
  }).format(instant);
}

export function formatUiCalendarMonth(date: Date, language: Language): string {
  return new Intl.DateTimeFormat(UI_DATE_LOCALES[language], { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(date.getFullYear(), date.getMonth(), 1)));
}

export function uiWeekdays(language: Language): string[] {
  const formatter = new Intl.DateTimeFormat(UI_DATE_LOCALES[language], { weekday: 'short', timeZone: 'UTC' });
  return Array.from({ length: 7 }, (_, day) => formatter.format(new Date(Date.UTC(2026, 10, day + 1))));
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

/**
 * A date for a document that leaves the clinic — an after-visit summary a
 * patient takes home, a referral letter another clinician reads.
 *
 * Deliberately not numeric. Canada has no single convention in daily use:
 * yyyy-MM-dd is the federal standard, dd/MM/yyyy follows French and British
 * usage, and MM/dd/yyyy arrives with every piece of American software and
 * paperwork. "03/04/2026" is therefore genuinely ambiguous here in a way it is
 * not in a country with one habit, and the two readings are a month apart. On
 * a follow-up date that is a missed appointment; on a date of birth in a
 * referral it is a patient-identification problem. Spelling the month removes
 * the question rather than picking a side of it.
 *
 * Formatted in the clinic's zone, not the browser's. These dates come from
 * timestamptz columns, and a visit finished at 21:00 in Toronto is already
 * tomorrow in UTC — rendering it in whatever zone the browser happens to be in
 * prints the wrong day for every late-afternoon appointment.
 */
export function formatDocumentDate(instant: Date): string {
  return formatClinicTime(instant, 'MMMM d, yyyy');
}

/**
 * The same, for a value that is a calendar date rather than an instant.
 *
 * A date of birth and a follow-up date are `date` columns. They name a day,
 * not a moment, and they have no timezone to be converted between — so the
 * clinic-zone treatment above is wrong for them, in a way that is easy to miss
 * because it looks more correct than what it replaces.
 *
 * The API sends them as 'YYYY-MM-DD', and `new Date('1980-03-04')` is parsed
 * as UTC midnight. Rendering that instant in any zone west of Greenwich lands
 * on the evening BEFORE, so a date of birth prints a day early — which is
 * exactly what this application was already doing, and what routing these
 * through the clinic zone would have preserved while appearing to fix it.
 *
 * Reading the value back in UTC recovers the day that was actually stored.
 * Strings are taken verbatim rather than round-tripped through Date at all,
 * because the only thing a parse can do here is reintroduce the problem.
 */
export function formatDocumentCalendarDate(value: Date | string): string {
  const day = typeof value === 'string' ? value.slice(0, 10) : calendarDayOf(value);
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return '';
  return formatInTimeZone(new Date(Date.UTC(y, m - 1, d)), 'UTC', 'MMMM d, yyyy');
}

/** A calendar date formatted for the interface; invalid dates throw rather than disappear. */
export function formatUiCalendarDate(value: Date | string, language: Language): string {
  const day = typeof value === 'string' ? value.slice(0, 10) : calendarDayOf(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) throw new RangeError('Invalid calendar date for interface display');
  const [, year, month, date] = match;
  const utcDate = new Date(Date.UTC(Number(year), Number(month) - 1, Number(date)));
  if (utcDate.getUTCFullYear() !== Number(year) || utcDate.getUTCMonth() !== Number(month) - 1 || utcDate.getUTCDate() !== Number(date)) {
    throw new RangeError('Invalid calendar date for interface display');
  }
  return new Intl.DateTimeFormat(UI_DATE_LOCALES[language], {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(utcDate);
}

/**
 * The day an instant falls on in the clinic's zone, written for the interface.
 * For a deadline held as a timestamp: "until November 24, 2026".
 */
export function formatUiInstantDate(instant: Date | string, language: Language): string {
  return formatUiCalendarDate(formatClinicTime(new Date(instant), 'yyyy-MM-dd'), language);
}

/**
 * A price with its currency code, placed as the language places it:
 * "CAD 50" in English, "50 CAD" in French. The code and not a symbol, because
 * "$" alone does not say whose dollars.
 */
export function formatUiPrice(amount: number, currency: string, language: Language): string {
  return new Intl.NumberFormat(UI_DATE_LOCALES[language], {
    style: 'currency',
    currency: currency.toUpperCase(),
    currencyDisplay: 'code',
    maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  }).format(amount);
}

/**
 * The calendar day a Date names. A Date that stands for a day is held at LOCAL
 * midnight (parseCalendarDate), so its day is its local parts. Older callers
 * still build them with `new Date('YYYY-MM-DD')`, which is UTC midnight: read
 * with local parts that is the evening before anywhere west of Greenwich, so a
 * Date that is midnight in UTC and not in the local zone is read in UTC. The
 * two forms cannot be confused outside a zone whose offset is zero, where they
 * are the same Date.
 */
function calendarDayOf(date: Date): string {
  const utcMidnight = date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0;
  const localMidnight = date.getHours() === 0 && date.getMinutes() === 0 && date.getSeconds() === 0 && date.getMilliseconds() === 0;
  return utcMidnight && !localMidnight ? date.toISOString().slice(0, 10) : toCalendarDate(date);
}
