/**
 * What a documented plan actually commits the clinic to.
 *
 * The plan section of a note is not a task list. It is a record of a
 * conversation, and most of what is in it is not work for the clinic: things
 * the patient agreed to do, things that were considered and not done, things
 * already finished, things the patient refused, and the return precautions
 * that are the single most common sentence in any plan. Turning that section
 * into tasks wholesale produces a list where the real commitments are
 * outnumbered by items nobody is supposed to act on — and a task list a
 * clinician stops trusting is worse than no task list, because the referral
 * that was genuinely promised is now buried in it.
 *
 * So the model is asked to classify rather than to summarise, and this module
 * holds what each classification is allowed to become. It is deliberately
 * separate from the dialog: these are the rules of the feature, they are the
 * part most likely to be got wrong, and they can be tested without rendering
 * anything or calling a model.
 *
 * NOTHING HERE DECIDES CLINICAL CORRECTNESS. A proposal that survives every
 * rule below is one that was documented, quoted, and is of a kind the clinic
 * acts on. Whether it should happen is the clinician's judgement, which is why
 * nothing is created without them selecting it.
 */

import { locateQuote, type ReviewSource, type SourceMatch } from '@/lib/sourceLocator';
import { inEnglish, type Translate } from '@/lib/uiMessages';

/**
 * What kind of thing the plan recorded.
 *
 * The six that are not clinic commitments exist as their own values rather
 * than as one "ignore" bucket because the screen shows them. A clinician who
 * sees three proposals cannot tell whether the plan held three items or
 * whether nine were silently dropped, and the second is the case where this
 * feature has failed them.
 */
export type ActionDisposition =
  /** The clinic said it would do something. The only kind that is work. */
  | 'clinic-commitment'
  /** The patient agreed to do something. Theirs, not the clinic's. */
  | 'patient-responsibility'
  /** "Come back if it gets worse." Advice given, not work scheduled. */
  | 'return-precaution'
  /** Real, but gated on something that has not happened yet. */
  | 'conditional'
  /** Weighed and not committed to. "Consider referral" is not a referral. */
  | 'considered'
  /** Already done during or before the visit. */
  | 'completed'
  /** Offered and refused, or cancelled. */
  | 'declined';

export const DISPOSITIONS: readonly ActionDisposition[] = [
  'clinic-commitment',
  'patient-responsibility',
  'return-precaution',
  'conditional',
  'considered',
  'completed',
  'declined',
];

interface DispositionRule {
  /**
   * Whether the clinician may turn it into a clinic task at all.
   *
   * False for the three that describe something which is not outstanding
   * work: a task to do what was already done, or what the patient refused,
   * puts an instruction in the queue that contradicts the record it came from.
   */
  proposable: boolean;
  /**
   * Whether it starts selected.
   *
   * Only explicit clinic commitments do. Everything else needs a deliberate
   * click, because the failure this must not have is a clinician pressing
   * Create on a pre-ticked list and finding afterwards that it queued a
   * referral the note only considered.
   */
  defaultSelected: boolean;
}

const RULES: Record<ActionDisposition, DispositionRule> = {
  'clinic-commitment': { proposable: true, defaultSelected: true },
  'patient-responsibility': { proposable: true, defaultSelected: false },
  'return-precaution': { proposable: false, defaultSelected: false },
  conditional: { proposable: true, defaultSelected: false },
  considered: { proposable: true, defaultSelected: false },
  completed: { proposable: false, defaultSelected: false },
  declined: { proposable: false, defaultSelected: false },
};

export function dispositionLabel(d: ActionDisposition, ui: Translate = inEnglish): string {
  switch (d) {
    case 'clinic-commitment':
      return ui('Clinic will do');
    case 'patient-responsibility':
      return ui('Patient will do');
    case 'return-precaution':
      return ui('Return precaution');
    case 'conditional':
      return ui('Conditional');
    case 'considered':
      return ui('Considered only');
    case 'completed':
      return ui('Already done');
    case 'declined':
      return ui('Declined or cancelled');
  }
}

export function isProposable(d: ActionDisposition): boolean {
  return RULES[d].proposable;
}

export function defaultSelected(d: ActionDisposition): boolean {
  return RULES[d].defaultSelected;
}

/** Shown on the row, so a proposal that is not offered says why. */
export function dispositionReason(d: ActionDisposition, ui: Translate = inEnglish): string {
  switch (d) {
    case 'clinic-commitment':
      return ui('The note records this as something the clinic said it would do.');
    case 'patient-responsibility':
      // Selectable, because "call to check they booked it" is a real clinic
      // task — but it is a DIFFERENT task from the one the patient agreed to,
      // and saying so is what stops the patient's errand becoming the
      // clinician's by default.
      return ui(
        'The note records this as the patient’s to do. Create a clinic task only if the clinic is following it up, and say so in the title.',
      );
    case 'return-precaution':
      // Separate from patient responsibilities because it is the most common
      // sentence in any plan and the most damaging to schedule: a task saying
      // "patient to return if fever develops" is due on a day that may never
      // come, and it ages into an overdue item nobody can close.
      return ui(
        'Safety-netting advice, not scheduled work. It depends on something that may never happen, so it has no due date and no owner in the clinic.',
      );
    case 'conditional':
      return ui(
        'This depends on a condition that has not been met. Keep the condition in the title if you create it.',
      );
    case 'considered':
      return ui(
        'The note weighed this without committing to it. Creating a task turns a consideration into an instruction, so it is yours to decide.',
      );
    case 'completed':
      return ui('The note records this as already done. There is nothing outstanding to track.');
    case 'declined':
      return ui('The note records this as declined or cancelled. A task would contradict the record.');
  }
}

/** A task kind, matching the values `tasks.task_type` already accepts. */
export type TaskType = 'follow-up' | 'callback' | 'lab-review' | 'refill' | 'referral' | 'general';

export const TASK_TYPES: readonly TaskType[] = [
  'follow-up',
  'callback',
  'lab-review',
  'refill',
  'referral',
  'general',
];

/** One action as the model reported it, before anything has been verified. */
export interface RawAction {
  disposition: string;
  taskType: string;
  title: string;
  description: string;
  /** Verbatim text from the note. Provenance, checked rather than trusted. */
  quote: string;
  /** The timing wording as documented, e.g. "in two weeks". Empty if none. */
  timingText: string;
  /** What the model could not resolve and the clinician has to settle. */
  ambiguity: string;
}

/**
 * A verified proposal, ready to show.
 *
 * `match` is the result of looking the quote up in the note itself, not the
 * model's assertion that it is there. That distinction is the whole of the
 * source-review discipline this reuses: the model is the thing being checked,
 * so it cannot also be the witness.
 */
export interface Proposal extends RawAction {
  id: string;
  disposition: ActionDisposition;
  taskType: TaskType;
  match: SourceMatch;
  /** The quote was searched for and is not in the note. Provenance failed. */
  citationFailed: boolean;
  fingerprint: string;
}

function asDisposition(value: string): ActionDisposition {
  const v = String(value ?? '').trim() as ActionDisposition;
  // An unrecognised disposition becomes the most conservative one that is
  // still shown. Defaulting to 'clinic-commitment' would let a new or
  // malformed label arrive pre-selected, which is the one direction this must
  // never fail in.
  return DISPOSITIONS.includes(v) ? v : 'considered';
}

function asTaskType(value: string): TaskType {
  const v = String(value ?? '').trim() as TaskType;
  return TASK_TYPES.includes(v) ? v : 'general';
}

/**
 * Case- and whitespace-folded, for identity only.
 *
 * Deliberately shallow. Anything cleverer — stemming, synonyms, edit distance
 * — would start merging "refer to cardiology" with "refer to respirology", and
 * two referrals to different services are two referrals however alike the
 * sentences look.
 */
function fold(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * A stable identity for one proposed action within one note.
 *
 * Built from the supporting quote AND the title, so re-running extraction over
 * an unchanged note proposes the same identities and the server can refuse the
 * duplicates. Both halves are needed: the quote alone would merge two actions
 * documented in one sentence ("refer to cardiology and book bloods"), and the
 * title alone would merge two identically-named actions arising from different
 * passages.
 *
 * WHAT THIS DOES NOT DO. It does not recognise the same commitment described
 * in different words. A second extraction that quotes a longer span, or
 * retitles "Refer to cardiology" as "Cardiology referral", produces a
 * different fingerprint and is offered again rather than suppressed. That is
 * the deliberate side to fail on: the screen lists what has already been
 * created from this note, so a clinician can see the repeat — whereas silently
 * merging two genuinely different referrals is invisible, and clinical.
 */
export function fingerprintOf(action: { title: string; quote: string }): string {
  return `${fold(action.quote)} ${fold(action.title)}`;
}

/**
 * Turns what the model returned into what the screen may show.
 *
 * Every quote is looked up in the note. A quote that is not there does not
 * suppress the proposal — the underlying action may still be real, and hiding
 * it would lose a commitment — but it is marked, and the screen refuses to
 * print unverified words in the place a clinician reads for evidence.
 */
export function verifyActions(raw: readonly RawAction[], noteSource: ReviewSource): Proposal[] {
  return raw.map((action, index) => {
    const quote = String(action.quote ?? '').trim();
    const match = locateQuote(quote, [noteSource]);
    const title = String(action.title ?? '').trim();
    return {
      ...action,
      id: `proposal-${index}`,
      title,
      description: String(action.description ?? '').trim(),
      quote,
      timingText: String(action.timingText ?? '').trim(),
      ambiguity: String(action.ambiguity ?? '').trim(),
      disposition: asDisposition(action.disposition),
      taskType: asTaskType(action.taskType),
      match,
      // 'unmatched' means the words were searched for and are not in the note.
      // 'no-quote' means none was offered, which the prompt allows for and
      // which is a weaker proposal rather than a failed citation.
      citationFailed: match.status === 'unmatched',
      fingerprint: fingerprintOf({ title, quote }),
    };
  });
}
