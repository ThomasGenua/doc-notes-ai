/**
 * Calendar dates — a date of birth, an insurance effective date, a retention
 * date — are days, not instants.
 *
 * The API sends them as 'YYYY-MM-DD' (server/src/db.ts keeps the driver from
 * turning them into Dates). `new Date('1962-04-11')` reads that as UTC
 * midnight, and anything that then formats it in the browser's zone lands on
 * the evening of April 10th in Ontario: every date of birth shown a day early,
 * and every insurance form that filled itself from it saved the wrong day back.
 *
 * These helpers keep a calendar date as its three numbers. `parseCalendarDate`
 * builds a Date at LOCAL midnight so date-fns' `format` and friends read the
 * right day; `toCalendarDate` goes back the other way from local parts, never
 * through UTC. Nothing here applies a time zone, because a day has none.
 */

const DAY = /^(\d{4})-(\d{2})-(\d{2})/;

/** A real calendar day, not "February 30th", which `new Date(y, m, d)` would quietly roll forward. */
function isRealDay(year: number, month: number, day: number): boolean {
  const probe = new Date(year, month - 1, day);
  return probe.getFullYear() === year && probe.getMonth() === month - 1 && probe.getDate() === day;
}

/**
 * 'YYYY-MM-DD' (or an ISO timestamp that begins with one, from before the
 * server sent plain dates) -> a Date at local midnight of that day.
 * Null for anything that is not a real calendar day.
 */
export function parseCalendarDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = DAY.exec(value.trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (!isRealDay(year, month, day)) return null;
  const parsed = new Date(year, month - 1, day);
  // Years 0-99 map to 1900-1999 in the two-argument constructor.
  parsed.setFullYear(year);
  return parsed;
}

/** A Date's LOCAL year, month and day as 'YYYY-MM-DD'. Not toISOString(), which is UTC. */
export function toCalendarDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Whatever names a calendar date — the API's string, or a Date already held in
 * local time — as a Date at local midnight. Null when there is no usable day.
 */
export function asLocalCalendarDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  if (typeof value === 'string') return parseCalendarDate(value);
  if (Number.isNaN(value.getTime())) return null;
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

/** Whole years between a date of birth and `today`, counting the birthday on the day. Null without a real DOB or if it is in the future. */
export function ageFromCalendarDate(
  dateOfBirth: string | Date | null | undefined,
  today: Date = new Date(),
): number | null {
  const dob = asLocalCalendarDate(dateOfBirth);
  if (!dob) return null;
  let age = today.getFullYear() - dob.getFullYear();
  const beforeBirthday =
    today.getMonth() < dob.getMonth() || (today.getMonth() === dob.getMonth() && today.getDate() < dob.getDate());
  if (beforeBirthday) age -= 1;
  return age < 0 ? null : age;
}
