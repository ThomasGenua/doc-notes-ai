import { CLINIC_TIME_ZONE } from './clinicTime';
import { withTitle, type LetterLanguage } from './referralLetter';
import { translatorFor } from './uiMessages';

/**
 * The text of a work or school note: what a patient hands an employer or a school.
 *
 * A pure function of what the clinician entered, for the same reasons as the
 * referral letter (src/lib/referralLetter.ts) and with the same refusals. What
 * is particular to this document:
 *
 *   - It says NOTHING about the illness unless the clinician types it. The
 *     recipient is an employer or a school, and the reason someone was seen is
 *     the patient's to share. `details` is the only place a reason can appear,
 *     and it is empty until somebody writes in it.
 *   - It states what the clinician can attest to, and no more: that the patient
 *     was seen on a date, and — if they chose to — that the patient is excused
 *     between two dates. The dates are calendar days, formatted as the days they
 *     are and never moved by a time zone.
 *   - It is not written without the two things a recipient will ask about: who
 *     was seen and on what day, and who is vouching for it.
 *   - It never names a pronoun. Nothing the software knows about a patient says
 *     how they should be referred to.
 */

export const NOTE_PURPOSES = ['work', 'school', 'other'] as const;
export type NotePurpose = (typeof NOTE_PURPOSES)[number];

/** The purpose the clinician chose. Anything else is not a purpose. */
export function attestedPurpose(value: unknown): NotePurpose | null {
  if (value === 'work' || value === 'school' || value === 'other') return value;
  return null;
}

export interface WorkNoteInput {
  language: LetterLanguage;
  /** The moment the note is written; its date is the clinic's, not the browser's. */
  now: Date;
  sender: { name: string; specialty?: string; licence?: string };
  patient: { name: string; /** YYYY-MM-DD; included only when the clinician chose to. */ dateOfBirth?: string };
  /** Employer, school or other recipient. Blank addresses the note "to whom it may concern". */
  addressee?: string;
  purpose: NotePurpose;
  /** YYYY-MM-DD: the day the patient was seen at this practice. */
  seenOn: string;
  /** YYYY-MM-DD, both or neither. */
  excusedFrom?: string;
  excusedTo?: string;
  /** YYYY-MM-DD: the first day back. Only with an absence. */
  returnOn?: string;
  restrictions?: string;
  /** Anything the clinician chooses to disclose. Empty means nothing is said about why. */
  details?: string;
}

export type WorkNoteProblem =
  | 'sender'
  | 'patient'
  | 'seenOn'
  | 'absenceIncomplete'
  | 'absenceOrder'
  | 'returnWithoutAbsence'
  | 'returnBeforeEnd'
  | 'seenInFuture';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The absence the clinician chose to attest, or nothing.
 * A turned-off absence, a half-filled one, or a return that is not after it
 * does not become dates on the chart. The reason and the restrictions stay out.
 */
export function attestedAbsence(input: {
  excuse?: boolean;
  excusedFrom?: string;
  excusedTo?: string;
  returnOn?: string;
}): { from: string; to: string; returnOn: string } | null {
  if (!input.excuse) return null;
  const from = input.excusedFrom ?? '';
  const to = input.excusedTo ?? '';
  if (!isCalendarDay(from) || !isCalendarDay(to) || from > to) return null;
  const returnOn = input.returnOn ?? '';
  return { from, to, returnOn: isCalendarDay(returnOn) && returnOn > to ? returnOn : '' };
}

/** True for a real calendar day in YYYY-MM-DD form (2026-02-30 is not one). */
export function isCalendarDay(value: string | undefined): value is string {
  if (!value || !DAY.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m! - 1 && date.getUTCDate() === d;
}

/** What is wrong with the entries, in the order the screen asks for them. Empty means the note can be written. */
export function workNoteProblems(
  input: Pick<WorkNoteInput, 'sender' | 'patient' | 'seenOn' | 'excusedFrom' | 'excusedTo' | 'returnOn'> & {
    /** The clinic's today, YYYY-MM-DD. A note cannot say a patient was seen on a day that has not come. */
    today?: string;
  },
): WorkNoteProblem[] {
  const problems: WorkNoteProblem[] = [];
  if (!input.patient.name.trim()) problems.push('patient');
  if (!isCalendarDay(input.seenOn)) problems.push('seenOn');
  else if (input.today && input.seenOn > input.today) problems.push('seenInFuture');

  const from = input.excusedFrom?.trim() || undefined;
  const to = input.excusedTo?.trim() || undefined;
  const ret = input.returnOn?.trim() || undefined;
  if (Boolean(from) !== Boolean(to) || (from && !isCalendarDay(from)) || (to && !isCalendarDay(to))) {
    problems.push('absenceIncomplete');
  } else if (from && to && from > to) {
    problems.push('absenceOrder');
  }
  if (ret) {
    if (!from || !to) problems.push('returnWithoutAbsence');
    else if (!isCalendarDay(ret) || ret <= to) problems.push('returnBeforeEnd');
  }
  if (!input.sender.name.trim()) problems.push('sender');
  return problems;
}

/**
 * A calendar day as the day it is, in the reader's language. Taken from its
 * parts and formatted in UTC, so no time zone can move it: "2026-03-01" is the
 * first of March in Toronto, in Honolulu and in Auckland.
 */
export function calendarDayLong(day: string, language: LetterLanguage): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(new Date(Date.UTC(y!, m! - 1, d!)));
}

function longDate(now: Date, language: LetterLanguage): string {
  return new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    timeZone: CLINIC_TIME_ZONE,
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(now);
}

export function buildWorkNote(input: WorkNoteInput): string {
  const ui = translatorFor(input.language);
  // French puts a no-break space before a colon.
  const colon = input.language === 'fr' ? '\u00a0:' : ':';
  const name = input.patient.name.trim();
  const senderName = withTitle(input.sender.name);
  const from = input.excusedFrom?.trim();
  const to = input.excusedTo?.trim();
  const ret = input.returnOn?.trim();
  const restrictions = input.restrictions?.trim();
  const details = input.details?.trim();

  const context: Record<NotePurpose, string> = {
    work: ui('work'),
    school: ui('school'),
    other: ui('usual activities'),
  };

  const parts: string[] = [
    ui('Medical note').toUpperCase(),
    `${ui('Date')}${colon} ${longDate(input.now, input.language)}`,
    `${ui('To')}${colon} ${input.addressee?.trim() || ui('To whom it may concern')}`,
    [
      `${ui('Re')}${colon} ${name}`,
      input.patient.dateOfBirth ? `${ui('Date of birth')}${colon} ${input.patient.dateOfBirth.slice(0, 10)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    ui('This is to confirm that {patient} was seen at this practice on {date}.', {
      patient: name,
      date: calendarDayLong(input.seenOn, input.language),
    }),
  ];

  if (from && to) {
    parts.push(
      ui('Please excuse {patient} from {context} from {from} to {to}, inclusive.', {
        patient: name,
        context: context[input.purpose],
        from: calendarDayLong(from, input.language),
        to: calendarDayLong(to, input.language),
      }),
    );
    if (ret) parts.push(ui('Expected return: {date}.', { date: calendarDayLong(ret, input.language) }));
  }
  if (restrictions) parts.push(ui('Restrictions or accommodations: {restrictions}', { restrictions }));
  if (details) parts.push(details);

  parts.push(
    ui('This note states only what is written above.'),
    [ui('Sincerely,'), senderName, input.sender.specialty?.trim() ?? '', input.sender.licence?.trim() ? `${ui('Licence no.')} ${input.sender.licence.trim()}` : '']
      .filter(Boolean)
      .join('\n'),
  );

  return parts.join('\n\n');
}

/** A file name that is safe on every system. */
export function workNoteFileName(patientName: string, now: Date): string {
  const slug = patientName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: CLINIC_TIME_ZONE }).format(now);
  return `medical-note-${slug || 'patient'}-${day}.txt`;
}
