/**
 * Closing, reopening, rescheduling and withdrawing a follow-up commitment —
 * the decisions, separated from the screen that presents them.
 *
 * WHAT COMPLETING ONE MEANS. This application does not place orders, send
 * referrals, book appointments or contact patients, and it cannot observe
 * whether any of those happened. So closing a reminder is a statement about
 * the reminder, and the vocabulary below is deliberately written that way:
 * `actioned-elsewhere` names the elsewhere in the value itself. There is no
 * plain "done", because "done" is the word the next reader turns into "the
 * referral was sent".
 *
 * That is not only a copy decision. A record that cannot be told apart from an
 * attestation is worse than no record, because the person reading it six
 * months later has no way to know which one it was.
 */

import { dueDateAllowed, isCalendarDate, type CalendarDate } from '@/lib/followUpDates';

export type FollowUpAction = 'complete' | 'reopen' | 'reschedule' | 'cancel';

export type CompletionOutcome = 'actioned-elsewhere' | 'no-action-needed';
export type CancellationReason =
  | 'no-longer-indicated'
  | 'patient-declined'
  | 'duplicate'
  | 'created-in-error';

export interface ClosureChoice {
  value: string;
  /** What the clinician picks. */
  label: string;
  /** What picking it commits them to, said before they pick it. */
  detail: string;
}

/**
 * Why a reminder is being closed as done.
 *
 * Two, and they mean opposite things about the visit: the work happened
 * somewhere this app cannot see, or it turned out not to be needed. Collapsing
 * them into one "completed" is the loss this list exists to prevent.
 */
export const COMPLETION_OUTCOMES: readonly ClosureChoice[] = [
  {
    value: 'actioned-elsewhere',
    label: 'The work was carried out elsewhere',
    detail:
      'You are recording that it was done in the system that does it — the EMR, the referral form, the booking desk. This app did not do it and cannot check.',
  },
  {
    value: 'no-action-needed',
    label: 'Reviewed, and nothing was needed',
    detail: 'You looked at it and decided no action was required.',
  },
];

/** Why a reminder is being withdrawn rather than discharged. */
export const CANCELLATION_REASONS: readonly ClosureChoice[] = [
  {
    value: 'no-longer-indicated',
    label: 'No longer indicated',
    detail: 'Circumstances changed and this is not the right action any more.',
  },
  {
    value: 'patient-declined',
    label: 'The patient declined',
    detail: 'Recorded against the reminder. It does not update the chart or the consent record.',
  },
  {
    value: 'duplicate',
    label: 'Covered by another reminder',
    detail: 'Another commitment already covers this work.',
  },
  {
    value: 'created-in-error',
    label: 'Created in error',
    detail: 'This should not have been created. The reminder stays visible, marked as withdrawn.',
  },
];

const OPEN_STATUSES = ['pending', 'in-progress'];
const CLOSED_STATUSES = ['completed', 'cancelled'];

export function isOpenStatus(status: string): boolean {
  return OPEN_STATUSES.includes(status);
}

/**
 * What can be done to a reminder in this state.
 *
 * A closed reminder is reopened, not rescheduled: putting a new date on
 * something that is finished would change two things at once and leave no
 * moment at which anybody decided it was live again.
 *
 * A status this list does not recognise — the task screen writes status
 * directly, and nothing constrains the column — offers nothing rather than
 * guessing. An unexpected value is a reason to look, not a reason to act.
 */
export function availableActions(status: string): FollowUpAction[] {
  if (isOpenStatus(status)) return ['complete', 'reschedule', 'cancel'];
  if (CLOSED_STATUSES.includes(status)) return ['reopen'];
  return [];
}

/** The choices an action offers, or none when it asks for no outcome. */
export function outcomeChoices(action: FollowUpAction): readonly ClosureChoice[] {
  if (action === 'complete') return COMPLETION_OUTCOMES;
  if (action === 'cancel') return CANCELLATION_REASONS;
  return [];
}

/** How a closed reminder reads, for the list. Null when it is still open. */
export function closureSummary(status: string, outcome: string | null): string | null {
  if (isOpenStatus(status)) return null;
  const choice = [...COMPLETION_OUTCOMES, ...CANCELLATION_REASONS].find((c) => c.value === outcome);
  if (choice) {
    return status === 'completed' ? `Closed — ${choice.label}` : `Withdrawn — ${choice.label}`;
  }
  // Closed without one of these outcomes: a row from before this existed, or
  // one closed on the task screen, which writes the status directly. Saying so
  // is better than showing "Closed" and letting it be read as a decision
  // somebody recorded here.
  if (status === 'completed') return 'Closed — no reason recorded';
  if (status === 'cancelled') return 'Withdrawn — no reason recorded';
  return null;
}

/**
 * Why a proposed new due date cannot be saved, or null when it can.
 *
 * Clearing the date is allowed and deliberate: "no due date" is a legitimate
 * outcome when the commitment is created, so it has to stay reachable
 * afterwards.
 */
export function rescheduleIssue(
  next: CalendarDate | null,
  current: string | null,
  today: CalendarDate,
): string | null {
  if (next === null) {
    return current === null ? 'This reminder already has no due date.' : null;
  }
  if (!isCalendarDate(next)) return 'Enter the new date as YYYY-MM-DD.';
  if (next === current) return 'That is already the due date.';
  if (!dueDateAllowed(next, today)) return 'That date has already passed.';
  return null;
}

/** Why an action cannot be submitted yet, or null when it can. */
export function submitIssue(
  action: FollowUpAction,
  draft: { outcome: string | null; dueDate: CalendarDate | null },
  current: { status: string; due_date: string | null },
  today: CalendarDate,
): string | null {
  if (!availableActions(current.status).includes(action)) {
    return 'That cannot be done to this reminder as it stands.';
  }
  if (action === 'reschedule') return rescheduleIssue(draft.dueDate, current.due_date, today);
  const choices = outcomeChoices(action);
  if (choices.length > 0 && !choices.some((c) => c.value === draft.outcome)) {
    return action === 'complete'
      ? 'Choose what closing this reminder means.'
      : 'Choose why this reminder is being withdrawn.';
  }
  return null;
}

/**
 * What to tell a clinician when the server refuses.
 *
 * The API deliberately replaces Postgres's own messages — they can quote row
 * contents — so the code and the status are all there is to work with, and
 * generic text for a conflict would leave a clinician re-clicking a button
 * that will never work. These three are worth telling apart: somebody else
 * moved it, it is no longer in a state this action fits, or it is not theirs.
 */
export function lifecycleErrorMessage(
  error: { status?: number; code?: string; message?: string } | null,
): string {
  if (!error) return 'That did not save.';
  if (error.code === '40001') {
    return 'This reminder changed somewhere else — another tab, another device, or the task list. The list below has been reloaded; check it and decide again.';
  }
  if (error.code === '55000') {
    return 'This reminder is no longer in a state that allows that. The list below has been reloaded.';
  }
  if (error.status === 409) {
    return 'This reminder changed while you were looking at it. The list below has been reloaded.';
  }
  if (error.status === 403) return 'This reminder is not yours to change.';
  return error.message || 'That did not save.';
}

/** Whether a failure means the list on screen is out of date. */
export function needsReload(error: { status?: number; code?: string } | null): boolean {
  return error?.status === 409 || error?.code === '40001' || error?.code === '55000';
}
