import { intakeKeys, type IntakeKey } from './connectedWorkflows';

/**
 * Turning a patient's pre-visit intake answers into text in a typed note.
 *
 * The scribe already passes selected intake fields to the drafting model with
 * an instruction to attribute them. A typed note has no model in between, so
 * the attribution has to be in the text itself: every block starts with a
 * heading that says these are the patient's own words, submitted before the
 * visit, and not confirmed by the clinician. Answers are collapsed onto one
 * line each so a patient cannot write a line that reads as a clinician's
 * heading ("OBJECTIVE:", "Exam: normal") inside the note.
 *
 * The note body is English like the rest of the note; the patient's answers
 * stay in the language they were written in, and the heading says which.
 */

export const PATIENT_REPORTED_HEADING = 'Patient-reported before the visit (pre-visit intake, not confirmed by the clinician)';

/** Clinician-facing English labels for the note body. */
export const INTAKE_NOTE_LABELS: Record<IntakeKey, string> = {
  concerns: 'Main concerns',
  timeline: 'Onset and course',
  medications: 'Medications reported',
  allergies: 'Allergies reported',
  changes: 'Other changes since last visit',
  questions: 'Questions for the clinician',
};

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English', fr: 'French', es: 'Spanish', pt: 'Portuguese', zh: 'Chinese', ja: 'Japanese', it: 'Italian',
};

export interface IntakeForNote {
  answers: Partial<Record<IntakeKey, string>>;
  submittedAt: string;
  language: string;
}

/** One line, so nothing the patient typed can start a line of its own. */
const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' / ').replace(/\s+/g, ' ').trim();

/** The labelled block, or '' when none of the chosen fields has an answer. */
export function patientReportedBlock(intake: IntakeForNote, fields: readonly IntakeKey[]): string {
  const lines = intakeKeys
    .filter((key) => fields.includes(key))
    .map((key) => [key, oneLine(intake.answers[key] ?? '')] as const)
    .filter(([, value]) => value)
    .map(([key, value]) => `- ${INTAKE_NOTE_LABELS[key]}: ${value}`);
  if (!lines.length) return '';
  const date = intake.submittedAt.slice(0, 10);
  const language = intake.language && intake.language !== 'en' ? `, written in ${LANGUAGE_NAMES[intake.language] ?? intake.language}` : '';
  return [`${PATIENT_REPORTED_HEADING}, submitted ${date}${language}:`, ...lines].join('\n');
}

const SUBJECTIVE_HEADING = /^[ \t]*(subjective|s)[ \t]*:[^\n]*$/im;

/**
 * Put the block at the top of the Subjective section: straight after its
 * heading line when there is one, under a new SUBJECTIVE heading on an empty
 * note, and above everything else on a note with no headings. Adding the same
 * block twice changes nothing.
 */
export function insertIntoSubjective(notes: string, block: string): string {
  if (!block || notes.includes(block)) return notes;
  if (!notes.trim()) return `SUBJECTIVE:\n${block}\n`;
  const heading = SUBJECTIVE_HEADING.exec(notes);
  if (!heading) return `${block}\n\n${notes}`;
  const end = heading.index + heading[0].length;
  return `${notes.slice(0, end)}\n${block}${notes.slice(end)}`;
}
