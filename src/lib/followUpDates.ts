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

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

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

const UNIT_DAYS: Record<string, number> = {
  day: 1,
  days: 1,
  week: 7,
  weeks: 7,
};

const MONTH_UNITS = new Set(['month', 'months', 'year', 'years']);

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

  // "today" and "tomorrow" are explicit, and a task due today is allowed.
  if (/\btoday\b/.test(text)) {
    return { status: 'resolved', date: encounterDate, unit: 'day', amount: 0 };
  }
  if (/\btomorrow\b/.test(text)) {
    return { status: 'resolved', date: addCalendarDays(encounterDate, 1), unit: 'day', amount: 1 };
  }

  // An already-explicit calendar date in the wording wins over any interval.
  const explicit = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (explicit && isCalendarDate(explicit[1])) {
    return { status: 'resolved', date: explicit[1], unit: 'date', amount: 0 };
  }

  // A range — "in 2 to 3 weeks" — is not one date. Picking either end is a
  // clinical choice, and picking the near end silently is the kind of help
  // that turns into a booking nobody made.
  if (/\b\d+\s*(?:-|–|to|or)\s*\d+\s*(day|days|week|weeks|month|months|year|years)\b/.test(text)) {
    return {
      status: 'ambiguous',
      why: ui('The note gives a range rather than one interval. Choose the date you mean.'),
    };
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

  const interval = text.match(
    /\b(\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*[-\s]?\s*(day|days|week|weeks|month|months|year|years)\b/,
  );
  if (!interval) {
    return {
      status: 'ambiguous',
      why: ui('The note says “{quote}”, and no interval could be read from it.', { quote: timingText.trim() }),
    };
  }

  const [, rawAmount, rawUnit] = interval;
  const amount = NUMBER_WORDS[rawAmount] ?? Number(rawAmount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { status: 'ambiguous', why: ui('The interval in the note could not be read as a number.') };
  }

  if (MONTH_UNITS.has(rawUnit)) {
    const months = rawUnit.startsWith('year') ? amount * 12 : amount;
    return {
      status: 'resolved',
      date: addCalendarMonths(encounterDate, months),
      unit: rawUnit,
      amount,
    };
  }

  return {
    status: 'resolved',
    date: addCalendarDays(encounterDate, amount * UNIT_DAYS[rawUnit]),
    unit: rawUnit,
    amount,
  };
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
  return isCalendarDate(due) && due < today;
}

export function isTodayDate(due: CalendarDate, today: CalendarDate = clinicTodayDate()): boolean {
  return due === today;
}
