/**
 * Turning documented timing into a due date, and refusing to when it cannot be
 * done honestly.
 *
 * A follow-up interval in a note is written relative to the visit: "review in
 * two weeks" means two weeks from the encounter, not two weeks from whenever
 * somebody happens to open the note. Resolving it against today is the obvious
 * mistake and it is silent — the task simply lands on the wrong day, and the
 * further the review is from the visit the further out it goes.
 *
 * EVERYTHING HERE IS A CALENDAR DATE, HELD AS A STRING.
 *
 * `tasks.due_date` is a `date` column. A due date names a day, not a moment,
 * and the moment `Date` gets involved the day starts moving: `new Date('
 * 2026-09-10')` is UTC midnight, which is the evening of the 9th everywhere in
 * Canada, and `d.toISOString().slice(0, 10)` on a local-midnight Date gives
 * the day before for the same reason. Both of those are in this codebase's
 * history and both print a follow-up one day early.
 *
 * So arithmetic is done on the calendar fields directly and the value never
 * leaves this module as anything but 'YYYY-MM-DD'. The clinic zone is used for
 * exactly one thing — deciding what "today" is, which is a genuine question
 * about where the clinic is — and never to convert a date that has no zone.
 *
 * WHAT IS NOT DONE HERE. No urgency is inferred from a diagnosis, and no
 * deadline is invented for an interval that was not documented. "Follow up if
 * needed" resolves to no date. A clinician can set one; the note did not.
 */

import { readDocumentedInterval } from './documentedInterval';
import { formatInTimeZone } from 'date-fns-tz';
import { CLINIC_TIME_ZONE } from '@/lib/clinicTime';
import { inEnglish, type Translate } from '@/lib/uiMessages';

/** A calendar date as stored and transmitted: 'YYYY-MM-DD'. */
export type CalendarDate = string;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function isCalendarDate(value: unknown): value is CalendarDate {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  // Round-tripping through UTC catches 2026-02-30 and 2026-13-01, which the
  // regex alone accepts. UTC is safe here precisely because both ends are
  // UTC — no zone is being crossed.
  const probe = new Date(Date.UTC(y, m - 1, d));
  return (
    probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d
  );
}

/**
 * The calendar date in a value read from a `date` column.
 *
 * It arrives as 'YYYY-MM-DD' — or, from a server that has not been told to
 * leave dates alone, as a timestamp at UTC midnight ('2026-09-22T00:00:00.000Z').
 * Both name the same day, and the first ten characters read it without going
 * through a `Date`, which would put it on the evening before west of Greenwich.
 * Anything else — a timestamp at another hour, a word — is not a calendar date
 * and is null.
 */
export function toCalendarDate(value: unknown): CalendarDate | null {
  if (typeof value !== 'string') return null;
  const head = value.slice(0, 10);
  const rest = value.slice(10);
  if (!DATE_ONLY.test(head) || !isCalendarDate(head)) return null;
  if (rest === '' || /^T00:00:00(\.0+)?(Z|[+-]00:?00)?$/.test(rest)) return head;
  return null;
}

/** Today in the clinic's zone. The one place a timezone legitimately applies. */
export function clinicTodayDate(now: Date = new Date()): CalendarDate {
  return formatInTimeZone(now, CLINIC_TIME_ZONE, 'yyyy-MM-dd');
}

/**
 * Adds days to a calendar date without going near local time.
 *
 * UTC throughout: the input is a bare calendar date, the arithmetic happens in
 * a zone with no DST, and the output is read back in the same zone. A day is
 * always 24 hours here, which is what a calendar date needs and what local
 * time cannot promise — adding 14 days across a DST boundary in a local Date
 * lands on 23:00 the previous evening.
 */
export function addCalendarDays(date: CalendarDate, days: number): CalendarDate {
  const [y, m, d] = date.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  return formatInTimeZone(shifted, 'UTC', 'yyyy-MM-dd');
}

/** Adds whole months, clamping to the end of a shorter month. */
export function addCalendarMonths(date: CalendarDate, months: number): CalendarDate {
  const [y, m, d] = date.split('-').map(Number);
  const targetMonth = m - 1 + months;
  // 31 January + 1 month has no correct answer; the last day of February is
  // the least surprising one, and silently landing on 3 March — which is what
  // Date's overflow does — is the worst.
  const lastOfTarget = new Date(Date.UTC(y, targetMonth + 1, 0)).getUTCDate();
  const shifted = new Date(Date.UTC(y, targetMonth, Math.min(d, lastOfTarget)));
  return formatInTimeZone(shifted, 'UTC', 'yyyy-MM-dd');
}

export type TimingResolution =
  /** An explicit interval, resolved against the encounter date. */
  | { status: 'resolved'; date: CalendarDate; unit: string; amount: number }
  /** Timing was documented but is not a computable interval. */
  | { status: 'ambiguous'; why: string }
  /** No timing was documented at all. */
  | { status: 'none' };


/**
 * Wording that names a time without naming an interval.
 *
 * Listed rather than inferred, and left unset rather than guessed. "Soon"
 * means something different after a chest-pain visit than after a wart, and
 * both readings are the clinician's to make — a date invented here would look
 * exactly like one they had chosen.
 */
const AMBIGUOUS = [
  'soon',
  'shortly',
  'asap',
  'as soon as possible',
  'in due course',
  'as needed',
  'prn',
  'when convenient',
  'at the next visit',
  'next visit',
  'in future',
  'periodically',
  'regularly',
  'routine',
  'ongoing',
];


/**
 * Resolves documented timing against the date of the encounter.
 *
 * Only explicit intervals resolve. Everything else is reported as ambiguous or
 * absent, and the caller leaves the due date unset — which is the honest
 * outcome and the one the screen is built to show, rather than a number that
 * looks like a decision somebody made.
 */
export function resolveTiming(
  timingText: string,
  encounterDate: CalendarDate,
  ui: Translate = inEnglish,
): TimingResolution {
  const text = String(timingText ?? '').trim().toLowerCase();
  if (!text) return { status: 'none' };
  if (!isCalendarDate(encounterDate)) {
    return { status: 'ambiguous', why: ui('The encounter date is not known, so an interval cannot be resolved.') };
  }

  // Only a single explicit date with an optional date prefix is accepted.
  // Dates embedded in negations, conditions or alternatives are not deadlines.
  const explicit = text.match(/^(?:(?:on|le|el|em|il)\s+)?(\d{4}-\d{2}-\d{2})[.!。]?$/);
  if (explicit && isCalendarDate(explicit[1])) {
    return { status: 'resolved', date: explicit[1], unit: 'date', amount: 0 };
  }
  if (/\b(?:\d+|two|three|deux|trois)\s*(?:-|–|to|or|a|à|ou)\s*(?:\d+|two|three|deux|trois)\b/.test(text)) {
    return { status: 'ambiguous', why: ui('The note gives a range rather than one interval. Choose the date you mean.') };
  }

  for (const phrase of AMBIGUOUS) {
    if (new RegExp(`\\b${phrase.replace(/ /g, '\\s+')}\\b`).test(text)) {
      return {
        status: 'ambiguous',
        why: ui('The note says “{quote}”, which does not name an interval. Set a date if you want one.', {
          quote: timingText.trim(),
        }),
      };
    }
  }

  const interval = readDocumentedInterval(timingText);
  if (!interval) {
    return { status: 'ambiguous', why: ui('The note says “{quote}”, and no interval could be read from it.', { quote: timingText.trim() }) };
  }
  const { amount, unit } = interval;
  const date = unit === 'months' || unit === 'years'
    ? addCalendarMonths(encounterDate, amount * (unit === 'years' ? 12 : 1))
    : addCalendarDays(encounterDate, amount * (unit === 'weeks' ? 7 : 1));
  return { status: 'resolved', date, unit, amount };
}

/**
 * Whether a proposed due date may be saved.
 *
 * A date in the past is refused — not because the arithmetic is wrong, but
 * because a task that is overdue the moment it is created is one nobody can
 * distinguish from a task that was missed. Today is allowed: same-day
 * follow-up is ordinary work, and the previous dialog forbade it by disabling
 * every date before `new Date()`, which is an instant rather than a day and so
 * ruled out the whole of today after midnight.
 */
export function dueDateAllowed(date: CalendarDate, today: CalendarDate = clinicTodayDate()): boolean {
  return isCalendarDate(date) && date >= today;
}

/**
 * Overdue and due-today, compared as calendar dates.
 *
 * date-fns `isPast`/`isToday` take a Date, so using them on a due date means
 * parsing one — and `new Date('2026-09-10')` is UTC midnight, which is already
 * "past" for the whole of the 10th in any Canadian timezone. Every task due
 * today rendered as overdue for that reason. String comparison is exact here
 * because 'YYYY-MM-DD' sorts lexicographically the way it sorts as a date.
 */
export function isOverdueDate(due: CalendarDate, today: CalendarDate = clinicTodayDate()): boolean {
  const day = toCalendarDate(due);
  return day !== null && day < today;
}

export function isTodayDate(due: CalendarDate, today: CalendarDate = clinicTodayDate()): boolean {
  return toCalendarDate(due) === today;
}
