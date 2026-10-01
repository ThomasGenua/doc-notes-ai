import { CLINIC_TIME_ZONE } from './clinicTime';
import type { Language } from './uiLanguage';
import { translatorFor } from './uiMessages';

/**
 * The text of a referral letter.
 *
 * A pure function of what the clinician entered, so it can be tested without a
 * screen and so the screen can hold the letter and the patient it was written
 * for together. The screen used to build this inline and keep the patient in
 * live form state: generate a letter for one patient, pick another, press Fax,
 * and the first patient's letter went out under the second's chart.
 *
 * WHAT THE LETTER WILL NOT DO
 *
 *   - Claim anything is attached unless the clinician selected those documents.
 *     A section with nothing in it is left out. "Documents included" is added
 *     only for the file names they chose.
 *   - Say "no known allergies". The chart holds a list; an empty list is "none
 *     recorded in the chart", which is what is known.
 *   - Take the sender from anywhere but the clinician's profile. Without a name
 *     there is no letter (see referralLetterProblems), not one signed "Physician".
 *
 * The letter is in English or French, the two languages a Canadian specialist
 * reads, whatever language the clinician's screen is in. It is a draft the
 * clinician edits before it leaves; the wording is an implementation draft, not
 * a translation reviewed by a native-speaker clinician (docs/multilingual-interface.md).
 */

export const LETTER_LANGUAGES = ['en', 'fr'] as const;
export type LetterLanguage = (typeof LETTER_LANGUAGES)[number];

/** Each language in its own name, as language pickers show them: the same in every interface language. */
export const LETTER_LANGUAGE_NAMES: Record<LetterLanguage, string> = { en: 'English', fr: 'Français' };

export const REFERRAL_URGENCIES = ['routine', 'soon', 'urgent'] as const;
export type ReferralUrgency = (typeof REFERRAL_URGENCIES)[number];

/** The specialties offered. "Other" is chosen when the one wanted is not here, and the name is typed. */
export const REFERRAL_SPECIALTIES = [
  'Cardiology',
  'Dermatology',
  'Endocrinology',
  'Gastroenterology',
  'Neurology',
  'Oncology',
  'Ophthalmology',
  'Orthopedics',
  'Pulmonology',
  'Psychiatry',
  'Rheumatology',
  'Urology',
  'General Surgery',
] as const;

type Translator = (source: string) => string;

/**
 * A listed specialty in the reader's language; anything else (a typed name) as
 * it was typed. A switch of literals rather than `ui(name)`, so the catalog
 * check can see every one.
 */
export function specialtyLabel(name: string, ui: Translator): string {
  switch (name) {
    case 'Cardiology': return ui('Cardiology');
    case 'Dermatology': return ui('Dermatology');
    case 'Endocrinology': return ui('Endocrinology');
    case 'Gastroenterology': return ui('Gastroenterology');
    case 'Neurology': return ui('Neurology');
    case 'Oncology': return ui('Oncology');
    case 'Ophthalmology': return ui('Ophthalmology');
    case 'Orthopedics': return ui('Orthopedics');
    case 'Pulmonology': return ui('Pulmonology');
    case 'Psychiatry': return ui('Psychiatry');
    case 'Rheumatology': return ui('Rheumatology');
    case 'Urology': return ui('Urology');
    case 'General Surgery': return ui('General Surgery');
    default: return name;
  }
}

export interface ReferralLetterInput {
  language: LetterLanguage;
  /** The moment the letter is written; its date is the clinic's, not the browser's. */
  now: Date;
  sender: { name: string; specialty?: string; licence?: string };
  recipient: { specialty: string; doctor?: string };
  patient: { name: string; /** YYYY-MM-DD */ dateOfBirth?: string };
  urgency: ReferralUrgency;
  reason: string;
  history?: string;
  allergies?: readonly string[];
  medications?: readonly string[];
  investigations?: string;
  /** File names the clinician chose to include. Omitted entirely when empty. */
  includedDocuments?: string[];
}

/** What is still missing, in the order the screen asks for it. Empty means the letter can be written. */
export function referralLetterProblems(input: Pick<ReferralLetterInput, 'sender' | 'recipient' | 'patient' | 'reason'>): Array<
  'sender' | 'patient' | 'specialty' | 'reason'
> {
  const problems: Array<'sender' | 'patient' | 'specialty' | 'reason'> = [];
  if (!input.patient.name.trim()) problems.push('patient');
  if (!input.recipient.specialty.trim()) problems.push('specialty');
  if (!input.reason.trim()) problems.push('reason');
  if (!input.sender.name.trim()) problems.push('sender');
  return problems;
}

/** "Dr." in front of a name, unless it already has a title. */
export function withTitle(name: string): string {
  const trimmed = name.trim();
  return /^(dr|dre|doctor|docteur|docteure)\b\.?/i.test(trimmed) ? trimmed : `Dr. ${trimmed}`;
}

/** One entry per line, trimmed, blanks dropped: the form's comma- or newline-separated boxes. */
export function splitList(value: string): string[] {
  return value
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function longDate(now: Date, language: LetterLanguage): string {
  return new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    timeZone: CLINIC_TIME_ZONE,
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(now);
}

export function buildReferralLetter(input: ReferralLetterInput): string {
  const ui = translatorFor(input.language);
  const urgencyLine: Record<ReferralUrgency, string> = {
    routine: ui('Routine'),
    soon: ui('Soon (within 2 weeks)'),
    urgent: ui('Urgent (within 48 hours)'),
  };

  const specialty = specialtyLabel(input.recipient.specialty.trim(), ui);
  const doctor = input.recipient.doctor?.trim();
  const senderName = withTitle(input.sender.name);
  const allergies = (input.allergies ?? []).map((a) => a.trim()).filter(Boolean);
  const medications = (input.medications ?? []).map((m) => m.trim()).filter(Boolean);

  // French puts a no-break space before a colon.
  const colon = input.language === 'fr' ? '\u00a0:' : ':';
  const block = (heading: string, body: string) => `${heading}\n${body.trim()}`;

  const parts: string[] = [
    ui('Referral letter').toUpperCase(),
    `${ui('Date')}${colon} ${longDate(input.now, input.language)}`,
    [
      `${ui('From')}${colon}`,
      senderName,
      input.sender.specialty?.trim() ?? '',
      input.sender.licence?.trim() ? `${ui('Licence no.')} ${input.sender.licence.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    [`${ui('To')}${colon}`, doctor || ui('Specialist'), specialty].join('\n'),
    [
      `${ui('Re')}${colon} ${input.patient.name.trim()}`,
      input.patient.dateOfBirth ? `${ui('Date of birth')}${colon} ${input.patient.dateOfBirth.slice(0, 10)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    `${ui('Urgency')}${colon} ${urgencyLine[input.urgency]}`,
    ui('Dear colleague,'),
    ui('I am referring the patient named above to {specialty} for assessment and management.', { specialty }),
    block(ui('Reason for referral'), input.reason),
  ];

  if (input.history?.trim()) parts.push(block(ui('Relevant history'), input.history));
  parts.push(block(ui('Allergies'), allergies.length ? allergies.join('\n') : ui('None recorded in the chart')));
  parts.push(
    block(ui('Current medications'), medications.length ? medications.join('\n') : ui('None recorded in the chart')),
  );
  if (input.investigations?.trim()) parts.push(block(ui('Investigations and results'), input.investigations));
  const included = (input.includedDocuments ?? []).map(name => name.trim()).filter(Boolean);
  if (included.length) parts.push(block(ui('Documents included'), included.join('\n')));

  parts.push(
    ui('Please send your findings and recommendations to me, and contact me if you need more information.'),
    ui('Thank you for seeing this patient.'),
    [ui('Sincerely,'), senderName, input.sender.specialty?.trim() ?? ''].filter(Boolean).join('\n'),
  );

  return parts.join('\n\n');
}

/** A file name that is safe on every system and carries no more of the patient than the clinician chose to put in it. */
export function referralFileName(patientName: string, now: Date): string {
  const slug = patientName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: CLINIC_TIME_ZONE }).format(now);
  return `referral-${slug || 'patient'}-${day}.txt`;
}
