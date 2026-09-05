import type { FormTemplate, FormTemplateField } from '@/lib/formTemplate';

/**
 * The state of one field on a form draft, and the rules for moving between
 * states.
 *
 * The whole feature turns on one distinction: what a model proposed versus what
 * a clinician stands behind. A form goes to an insurer, an employer or a
 * government body and is acted on by someone who cannot see how it was
 * produced. So a proposal is never an answer until a person says so, and the
 * two are never rendered alike.
 *
 * States, and what each means to the person reading the screen:
 *
 *   suggested       — drafted from the sources, nobody has looked at it yet.
 *   accepted        — the clinician read the proposal and stands behind it.
 *   edited          — the clinician changed it. The text is theirs, not the
 *                     model's, and it is labelled as theirs on the export.
 *   clinician       — they wrote it from nothing. Judgment fields start here
 *                     and can never leave.
 *   needs-info      — the sources do not answer it. NOT the same as empty: it
 *                     is a positive finding that the record is silent, which is
 *                     often the honest answer to put on the form.
 *   conflict        — the sources disagree. Deliberately unresolvable by the
 *                     software; see below.
 *   rejected        — the clinician read the proposal and rejected it. The
 *                     field is unanswered and stays visibly unanswered.
 *
 * WHY `conflict` IS ITS OWN STATE AND NOT A LOW SCORE
 *
 * Two notes say different doses. Picking one is a clinical decision made on
 * evidence the software cannot weigh — which note the clinician trusts, whether
 * the later one supersedes or is a typo, whether both are true at different
 * times. Choosing silently is the failure mode that puts a wrong dose on a form
 * nobody re-checks. So the conflict is shown with both statements, both dates
 * and both sources, and the field stays unanswered until a person acts.
 *
 * There are no confidence scores anywhere in this module. A number would be
 * read as a probability, this repository has no validated way to produce one,
 * and "0.82" invites a clinician to skim what they should read.
 */

export const ANSWER_STATES = [
  'suggested',
  'accepted',
  'edited',
  'clinician',
  'needs-info',
  'conflict',
  'rejected',
] as const;
export type AnswerState = (typeof ANSWER_STATES)[number];

/** Where a piece of evidence came from, kept so the export can attribute it. */
export const EVIDENCE_ORIGINS = [
  'clinician-note',
  'structured-chart',
  'patient-reported',
  'imported-record',
] as const;
export type EvidenceOrigin = (typeof EVIDENCE_ORIGINS)[number];

export interface AnswerEvidence {
  /** The source record this came from. Validated server-side against the selection. */
  sourceId: string;
  /** The source's version at the time of drafting, where it has one. */
  sourceVersion: number | null;
  /** When the source was written — not when the form was drafted. */
  sourceDate: string;
  /** Verbatim from the source. Rejected server-side if it is not findable there. */
  excerpt: string;
  origin: EvidenceOrigin;
}

export interface FieldConflict {
  /** Two or more statements that cannot both be put on the form. */
  statements: Array<{ text: string; sourceId: string; sourceDate: string }>;
  /** What disagrees, in a sentence, for the clinician deciding. */
  summary: string;
}

export interface FieldAnswer {
  fieldId: string;
  state: AnswerState;
  /** The text that would go on the form. Empty for every unanswered state. */
  value: string;
  /** What the model proposed, kept even after an edit so the diff is showable. */
  proposed: string | null;
  evidence: AnswerEvidence[];
  conflict: FieldConflict | null;
  /** Why the sources could not answer it, for `needs-info`. */
  limitation: string | null;
  /** Set when this answer was part of an approval, and cleared when it changes. */
  approvedAt: string | null;
}

const UNANSWERED: readonly AnswerState[] = ['needs-info', 'conflict', 'rejected'];

/** True when nothing would be printed in the field. */
export function isUnanswered(answer: FieldAnswer): boolean {
  return UNANSWERED.includes(answer.state) || answer.value.trim().length === 0;
}

/** True when a person, rather than a model, wrote what is in the field. */
export function isClinicianAuthored(answer: FieldAnswer): boolean {
  return answer.state === 'edited' || answer.state === 'clinician';
}

/** True when the field holds an unreviewed model proposal. */
export function isUnreviewedProposal(answer: FieldAnswer): boolean {
  return answer.state === 'suggested';
}

export function emptyAnswer(field: FormTemplateField): FieldAnswer {
  return {
    fieldId: field.id,
    // A judgment field is never drafted, so it opens as the clinician's to
    // write and stays that way. There is no state it could move to that would
    // mean "a model suggested this".
    state: field.answerKind === 'judgment' ? 'clinician' : 'needs-info',
    value: '',
    proposed: null,
    evidence: [],
    conflict: null,
    limitation:
      field.answerKind === 'judgment'
        ? 'This asks for your judgement. It is not drafted from the chart.'
        : null,
    approvedAt: null,
  };
}

/**
 * Applies a clinician's edit.
 *
 * The proposal is kept rather than overwritten: the clinician may want to see
 * what they changed, and the export needs to know the text is theirs. Approval
 * is dropped, because an approved answer that changed is no longer the answer
 * that was approved.
 */
export function editAnswer(answer: FieldAnswer, value: string): FieldAnswer {
  return { ...answer, state: 'edited', value, approvedAt: null };
}

/**
 * The clinician writes the answer themselves.
 *
 * On a factual field that is an edit — the draft's proposal is kept alongside
 * so the change is showable. On a judgment field there was never a proposal:
 * the answer is theirs from the start and is labelled as such, not as an
 * edit of something.
 */
export function writeAnswer(field: FormTemplateField, answer: FieldAnswer, value: string): FieldAnswer {
  if (field.answerKind === 'judgment') {
    return { ...answer, state: 'clinician', value, proposed: null, evidence: [], approvedAt: null };
  }
  return editAnswer(answer, value);
}

export function acceptAnswer(answer: FieldAnswer): FieldAnswer {
  // Nothing to accept in an unanswered state; accepting a conflict would be
  // exactly the silent resolution this module exists to prevent.
  if (answer.state !== 'suggested') return answer;
  return { ...answer, state: 'accepted', value: answer.proposed ?? answer.value };
}

export function rejectAnswer(answer: FieldAnswer): FieldAnswer {
  return { ...answer, state: 'rejected', value: '', approvedAt: null };
}

/**
 * Whether a regenerated proposal may land on this field.
 *
 * It may not touch anything a person has decided. A clinician who typed an
 * answer, accepted one, or rejected one has done the work this feature exists
 * to save them; overwriting it on the next generation would make regeneration
 * something they learn never to press.
 *
 * `conflict` is protected too, but for a different reason: the clinician is
 * being asked to resolve it, and replacing the conflict with a fresh proposal
 * while they read it would answer the question on their behalf.
 */
export function acceptsRegeneration(answer: FieldAnswer): boolean {
  return answer.state === 'suggested' || answer.state === 'needs-info';
}

/**
 * Required fields that would go out unanswered.
 *
 * Reported rather than blocking. A form legitimately goes out with a field the
 * record cannot answer, and the clinician is the one who decides that — but
 * they decide it knowingly, having been told which fields and why.
 */
export function unresolvedRequired(
  template: FormTemplate,
  answers: Record<string, FieldAnswer>,
): FormTemplateField[] {
  return template.fields.filter((field) => {
    if (!field.required) return false;
    const answer = answers[field.id];
    return !answer || isUnanswered(answer);
  });
}

/**
 * Fields still carrying a suggestion nobody has accepted, edited or rejected.
 *
 * An approval cannot be given while any remain: stamping a suggestion would
 * make the model's words the clinician's without the clinician having read
 * them, and leaving it unstamped would print an unreviewed answer on an
 * approved document. Each one is a decision the review step exists to take.
 */
export function unreviewedSuggestions(
  template: FormTemplate,
  answers: Record<string, FieldAnswer>,
): FormTemplateField[] {
  return template.fields.filter((field) => {
    const answer = answers[field.id];
    return answer ? isUnreviewedProposal(answer) : false;
  });
}

/**
 * Whether an approval still describes what is on screen.
 *
 * Approval is per-answer rather than a flag on the draft, so changing one field
 * invalidates that field's approval and nothing else — and the document as a
 * whole is approved only while every answered field still carries the stamp it
 * was approved under.
 */
export function approvalIsIntact(answers: Record<string, FieldAnswer>): boolean {
  const values = Object.values(answers);
  if (values.length === 0) return false;
  return values.every((answer) => isUnanswered(answer) || answer.approvedAt !== null);
}

export const ANSWER_STATE_LABELS: Record<AnswerState, { label: string; hint: string }> = {
  suggested: { label: 'Suggested', hint: 'Drafted from the sources. Nobody has reviewed it yet.' },
  accepted: { label: 'Accepted', hint: 'You read the suggestion and accepted it.' },
  edited: { label: 'You edited this', hint: 'Your wording, not the draft’s.' },
  clinician: { label: 'Your answer', hint: 'Written by you. Not drafted from the chart.' },
  'needs-info': {
    label: 'Needs information',
    hint: 'The selected records do not answer this. That may itself be the right thing to say.',
  },
  conflict: {
    label: 'Sources disagree',
    hint: 'Two records say different things. Choose one, write your own, or leave it blank.',
  },
  rejected: { label: 'Rejected', hint: 'You rejected the suggestion. The field is blank.' },
};
