/**
 * The state of a review in progress: what is proposed, what the clinician has
 * changed, and what will actually be created.
 *
 * Separate from the dialog because these are the decisions worth being sure
 * about — which rows arrive selected, which dates are safe to fill in, what a
 * clinician's edit does to a proposal's identity — and none of them needs a
 * DOM to check.
 */

import {
  defaultSelected,
  isProposable,
  type Proposal,
  type TaskType,
} from '@/lib/followUpActions';
import {
  clinicTodayDate,
  dueDateAllowed,
  resolveTiming,
  type CalendarDate,
  type TimingResolution,
} from '@/lib/followUpDates';
import { inEnglish, type Translate } from '@/lib/uiMessages';

export type Priority = 'low' | 'medium' | 'high' | 'urgent';

/**
 * One proposal plus everything the clinician has done to it.
 *
 * `edited` is tracked per field rather than as one flag so the screen can say
 * which parts are the clinician's. A generated title that has been rewritten
 * is no longer a suggestion, and showing it with the same "proposed" styling
 * as an untouched one hides the most important thing about it.
 */
export interface Draft {
  proposal: Proposal;
  selected: boolean;
  dismissed: boolean;
  title: string;
  description: string;
  taskType: TaskType;
  priority: Priority;
  /** Null means no due date, which is a legitimate and common outcome. */
  dueDate: CalendarDate | null;
  /** What the documented wording resolved to, kept for display. */
  timing: TimingResolution;
  /**
   * A calculated date has to be confirmed before it can be saved.
   *
   * Arithmetic on "in two weeks" is easy; being sure the clinician meant two
   * weeks from the visit rather than two weeks from the review is not
   * something the code can settle, so it asks. A date the clinician typed
   * themselves needs no confirmation — they just set it.
   */
  dateConfirmed: boolean;
  edited: { title: boolean; description: boolean; dueDate: boolean; type: boolean; priority: boolean };
  /** This exact proposal has already been created from this note. */
  alreadyCreated: boolean;
  /**
   * The day this review was built against.
   *
   * Carried on the draft so one review is judged against one day. `buildDrafts`
   * takes `today` and `blockingIssue` read the wall clock, which meant the same
   * due date could be offered by one and refused by the other — a clinician
   * reviewing at 23:59 confirmed a same-day task and had Create blocked at
   * 00:00 with "That due date has already passed", about a date they had
   * already been asked to confirm and no longer had a way to satisfy.
   *
   * Fixing it the other way — re-reading the clock everywhere — would keep
   * that. The date a task is due is the day the clinician decided it, not the
   * day they happened to finish clicking, and refusing it mid-review is the
   * worse of the two failures.
   */
  asOf: CalendarDate;
}

/** A task already created from this note, as the server reports it. */
export interface ExistingTask {
  id: string;
  title: string;
  proposal_fingerprint: string | null;
  due_date: string | null;
  status: string;
  source_changed: boolean;
  source_note_version: number | null;
  /** The passage the task was justified by, stored with it. */
  source_quote?: string | null;
  /**
   * The concurrency token, handed back untouched when acting on the task.
   *
   * Opaque on purpose: it is the row's updated_at as the database rendered it,
   * and the moment the client parses it into a Date it loses the microseconds
   * that make it match. Nothing here reads it — it is carried, compared by the
   * database, and returned.
   */
  updated_at?: string;
  completed_at?: string | null;
  /**
   * Why the reminder is closed, from a fixed vocabulary about the REMINDER.
   * Never an assertion that a referral was sent, an order placed, an
   * appointment booked or a patient contacted; see followUpLifecycle.ts.
   */
  closure_outcome?: string | null;
  closure_note?: string | null;
  /** How many recorded actions this commitment has behind it. */
  event_count?: number;
}

export interface DraftInput {
  proposals: readonly Proposal[];
  /** The date of the encounter the note documents. Relative timing anchors here. */
  encounterDate: CalendarDate;
  existing: readonly ExistingTask[];
  today?: CalendarDate;
}

/**
 * Turns verified proposals into editable drafts.
 *
 * Three things decide whether a row starts selected, and all three must hold:
 * the disposition is one the clinic acts on, it is not a repeat of something
 * already created from this note, and its citation was verified. The last is
 * the strictest — a proposal whose quote is not in the note may still be real,
 * but it starts unticked because the one piece of evidence for it did not
 * check out.
 */
export function buildDrafts({ proposals, encounterDate, existing, today = clinicTodayDate() }: DraftInput): Draft[] {
  const createdFingerprints = new Set(
    existing.map((task) => task.proposal_fingerprint).filter((f): f is string => Boolean(f)),
  );

  return proposals.map((proposal) => {
    const timing = resolveTiming(proposal.timingText, encounterDate);
    // A resolved date still in the future is offered; one that has already
    // passed is not. A two-week review documented in a note being cleared a
    // month later resolves to a date in the past, and filling it in would
    // create a task that is overdue the moment it exists.
    const resolved = timing.status === 'resolved' && dueDateAllowed(timing.date, today) ? timing.date : null;
    const alreadyCreated = createdFingerprints.has(proposal.fingerprint);

    return {
      proposal,
      selected:
        isProposable(proposal.disposition) &&
        defaultSelected(proposal.disposition) &&
        !alreadyCreated &&
        !proposal.citationFailed,
      dismissed: false,
      title: proposal.title,
      description: proposal.description,
      taskType: proposal.taskType,
      priority: 'medium',
      dueDate: resolved,
      timing,
      // Nothing is confirmed on arrival. A calculated date that arrives
      // pre-confirmed is one nobody looked at.
      dateConfirmed: false,
      edited: { title: false, description: false, dueDate: false, type: false, priority: false },
      alreadyCreated,
      asOf: today,
    };
  });
}

/** Whether a draft may be selected at all. */
export function selectable(draft: Draft): boolean {
  return isProposable(draft.proposal.disposition) && !draft.alreadyCreated && !draft.dismissed;
}

/**
 * Why a selected draft cannot be created yet, or null when it can.
 *
 * Returned as a message rather than a boolean because every one of these is
 * something the clinician has to act on, and a disabled Create button with no
 * explanation is the worst version of this screen.
 */
export function blockingIssue(draft: Draft, ui: Translate = inEnglish): string | null {
  if (!draft.selected) return null;
  if (!draft.title.trim()) return ui('This task needs a title.');
  if (draft.dueDate && !draft.edited.dueDate && !draft.dateConfirmed) {
    return ui('Confirm the calculated due date, or clear it.');
  }
  if (draft.dueDate && !dueDateAllowed(draft.dueDate, draft.asOf)) {
    return ui('That due date has already passed.');
  }
  return null;
}

/** Every reason the current selection cannot be created, in row order. */
export function blockingIssues(
  drafts: readonly Draft[],
  ui: Translate = inEnglish,
): Array<{ draft: Draft; issue: string }> {
  return drafts
    .map((draft) => ({ draft, issue: blockingIssue(draft, ui) }))
    .filter((entry): entry is { draft: Draft; issue: string } => entry.issue !== null);
}

export interface TaskPayload {
  title: string;
  description: string;
  task_type: TaskType;
  priority: Priority;
  due_date: string;
  source_quote: string;
  fingerprint: string;
}

/**
 * What will be sent, built from the selection alone.
 *
 * The fingerprint is the ORIGINAL proposal's, not one recomputed from the
 * edited title. A clinician renaming "Refer to cardiology" to "Cardiology
 * referral — urgent" has not created a second action, and recomputing here
 * would let the same proposal be created twice by editing it in between.
 *
 * The quote travels with the task rather than being re-derived later, so the
 * passage a task was justified by survives an edit to the note.
 */
export function selectedPayload(drafts: readonly Draft[]): TaskPayload[] {
  return drafts
    .filter((draft) => draft.selected && selectable(draft) && !blockingIssue(draft))
    .map((draft) => ({
      title: draft.title.trim(),
      description: draft.description.trim(),
      task_type: draft.taskType,
      priority: draft.priority,
      due_date: draft.dueDate ?? '',
      source_quote: draft.proposal.quote,
      fingerprint: draft.proposal.fingerprint,
    }));
}

/**
 * Applies an edit, and records that it was one.
 *
 * Editing a date counts as setting it, so the confirmation requirement lifts:
 * the clinician has just chosen the value, which is a stronger statement than
 * confirming one that was calculated for them.
 */
export function editDraft(draft: Draft, patch: Partial<Pick<Draft, 'title' | 'description' | 'taskType' | 'priority' | 'dueDate'>>): Draft {
  const next: Draft = { ...draft, ...patch, edited: { ...draft.edited } };
  if (patch.title !== undefined) next.edited.title = patch.title !== draft.proposal.title;
  if (patch.description !== undefined) next.edited.description = patch.description !== draft.proposal.description;
  if (patch.taskType !== undefined) next.edited.type = patch.taskType !== draft.proposal.taskType;
  if (patch.priority !== undefined) next.edited.priority = patch.priority !== 'medium';
  if (patch.dueDate !== undefined) {
    next.edited.dueDate = true;
    next.dateConfirmed = true;
  }
  return next;
}

/** Whether the clinician has changed anything, for the discard warning. */
export function hasClinicianWork(drafts: readonly Draft[]): boolean {
  return drafts.some(
    (d) =>
      d.dismissed ||
      d.dateConfirmed ||
      Object.values(d.edited).some(Boolean) ||
      d.selected !== buildSelectionBaseline(d),
  );
}

function buildSelectionBaseline(draft: Draft): boolean {
  return (
    isProposable(draft.proposal.disposition) &&
    defaultSelected(draft.proposal.disposition) &&
    !draft.alreadyCreated &&
    !draft.proposal.citationFailed
  );
}
