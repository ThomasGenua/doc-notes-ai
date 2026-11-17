import { intakeKeys, type IntakeKey } from './connectedWorkflows';
import { insertIntoSubjective, patientReportedBlock, type IntakeForNote } from './intakeNote';
import { unfilledBlanks } from './smartPhrases';
import { VISIT_TEMPLATES, type VisitTemplateId } from './visitTemplates';

/**
 * Portal pre-charting: before the visit, the doctor turns the patient's portal
 * intake into an unsigned draft note for that visit.
 *
 * The draft is a visit-type starter with the patient's chosen answers added to
 * Subjective under the patient-reported heading. The patient's words never
 * fill a starter's blanks: "Presenting complaint: ***" stays a blank even when
 * the patient wrote their concern, because what the patient reports and what
 * the doctor records are different things. So a pre-charted draft always has
 * blanks, and cannot be signed until the doctor has worked through it.
 */

/** The starter that usually fits a booked visit type. Only a suggestion; the doctor chooses. */
export function suggestedTemplate(appointmentType: string | null | undefined): VisitTemplateId {
  switch ((appointmentType ?? '').trim().toLowerCase()) {
    case 'annual':
    case 'annual-physical':
    case 'physical':
      return 'annual';
    case 'urgent':
    case 'acute':
    case 'walk-in':
      return 'acute';
    case 'mental-health':
      return 'mental-health';
    case 'prenatal':
      return 'prenatal';
    default:
      return 'follow-up';
  }
}

/** Answered fields, in form order: what the pre-chart dialog offers and ticks by default. */
export function answeredFields(answers: Partial<Record<IntakeKey, string>>): IntakeKey[] {
  return intakeKeys.filter((key) => answers[key]?.trim());
}

/**
 * The draft note text: the chosen starter, with the patient-reported block at
 * the top of Subjective. Null when nothing chosen has an answer, or if the
 * result would somehow have no blanks, so a draft that could be signed
 * untouched is never offered.
 */
export function preChartNoteText(templateId: VisitTemplateId, intake: IntakeForNote, fields: readonly IntakeKey[]): string | null {
  const template = VISIT_TEMPLATES.find((t) => t.id === templateId);
  if (!template) return null;
  const block = patientReportedBlock(intake, fields);
  if (!block) return null;
  const text = insertIntoSubjective(template.body, block);
  return unfilledBlanks(text) > 0 ? text : null;
}

/** How the pre-chart for a visit stands, from the queue row. */
export type PreChartState = 'ready' | 'precharted' | 'corrected' | 'documented';

export function preChartState(row: { noteId: string | null; noteHash: string | null; hash: string }): PreChartState {
  if (!row.noteId) return 'ready';
  if (!row.noteHash) return 'documented';
  return row.noteHash === row.hash ? 'precharted' : 'corrected';
}
