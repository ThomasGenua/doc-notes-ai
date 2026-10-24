import { noteBodyTextForRole, splitNoteBody } from '@/lib/noteBody';

/**
 * What a referral letter may take from a signed note.
 *
 * The reason is the chief complaint. Relevant history starts from the reported
 * (subjective) section. The assessment is included only when the clinician
 * asks for it. Examination findings and the plan are never included. An
 * unstructured note has no subjective section, so nothing from its body is
 * copied: the whole text is not treated as history.
 */
export interface ReferralFromNote {
  reason: string;
  reported: string;
  /** Empty unless the clinician included the assessment. Never the plan. */
  assessment: string;
}

export function referralFromNote(
  note: { chiefComplaint?: string | null; notes?: string | null; sections?: unknown },
  options: { includeAssessment: boolean },
): ReferralFromNote {
  const body = splitNoteBody(note.notes, note.sections);
  return {
    reason: (note.chiefComplaint ?? '').trim(),
    reported: noteBodyTextForRole(body, 'subjective').trim(),
    assessment: options.includeAssessment ? noteBodyTextForRole(body, 'assessment').trim() : '',
  };
}

/**
 * The history box: reported text, then the assessment under a heading the
 * screen translated, then the chart's medical history. The heading is passed
 * in so this stays independent of the interface language.
 */
export function referralHistoryFromNote(parts: {
  reported: string;
  assessment: string;
  assessmentHeading: string;
  chartHistory: string;
}): string {
  const assessment = parts.assessment.trim();
  const assessmentBlock = assessment
    ? [parts.assessmentHeading.trim(), assessment].filter(Boolean).join('\n')
    : '';
  return [parts.reported.trim(), assessmentBlock, parts.chartHistory.trim()].filter(Boolean).join('\n\n');
}
