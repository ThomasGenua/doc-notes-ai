/**
 * What the account's plan lets it do, as the screens say it.
 *
 * The server decides (server/src/billing/access-rule.ts) and refuses with a
 * 402 and a code. This turns its answer into the one thing each screen needs:
 * which notice to show, whether to start work that would only be refused at
 * the end of it, and what a refusal should be called.
 */

export type AccessLevel = 'full' | 'finishing' | 'read_only' | 'none';
export type AccessReason = 'superadmin' | 'subscription' | 'clinic' | 'trial' | 'trial_ended' | 'lapsed' | 'no_plan';

export interface TrialState {
  noteLimit: number;
  notesUsed: number;
  notesLeft: number;
  endedAt: string | null;
  finishUntil: string | null;
}

export interface PlanAccess {
  access: { level: AccessLevel; reason: AccessReason; paymentDueBy: string | null };
  trial: TrialState | null;
}

/** The codes a 402 carries when the plan, not the request, is why it was refused. */
export const PLAN_REFUSAL_CODES = [
  'subscription_required',
  'trial_ended',
  'subscription_inactive',
  'trial_ai_allowance_used',
] as const;
export type PlanRefusalCode = (typeof PLAN_REFUSAL_CODES)[number];

/**
 * The plan refusal a response is, if it is one.
 *
 * A 402 without one of these codes is something else: the model provider's
 * own "credits exhausted" passes through as a bare 402, and offering a
 * clinician a subscription for the operator's unpaid bill would be wrong.
 */
export function planRefusalCode(status: number | undefined, code: unknown): PlanRefusalCode | null {
  if (status !== 402 || typeof code !== 'string') return null;
  return (PLAN_REFUSAL_CODES as readonly string[]).includes(code) ? (code as PlanRefusalCode) : null;
}

export type PlanNotice =
  | { kind: 'trial'; notesLeft: number; noteLimit: number }
  | { kind: 'trial_finishing'; finishUntil: string | null }
  | { kind: 'trial_over' }
  | { kind: 'payment_due'; dueBy: string }
  | { kind: 'lapsed' }
  | { kind: 'no_plan' };

/** The standing notice for this account, or null when there is nothing to say. */
export function planNotice(plan: PlanAccess | null | undefined): PlanNotice | null {
  if (!plan) return null;
  const { access, trial } = plan;
  if (access.reason === 'superadmin') return null;
  if (access.reason === 'subscription') {
    return access.paymentDueBy ? { kind: 'payment_due', dueBy: access.paymentDueBy } : null;
  }
  if (access.reason === 'trial' && trial) {
    return { kind: 'trial', notesLeft: trial.notesLeft, noteLimit: trial.noteLimit };
  }
  if (access.reason === 'trial_ended') {
    return access.level === 'finishing'
      ? { kind: 'trial_finishing', finishUntil: trial?.finishUntil ?? null }
      : { kind: 'trial_over' };
  }
  if (access.reason === 'lapsed') return { kind: 'lapsed' };
  if (access.reason === 'no_plan') return { kind: 'no_plan' };
  return null;
}

/**
 * The refusal a new recording would meet, or null when it may start.
 *
 * Asked before recording begins. The server would refuse the transcription
 * anyway, but only once the visit is over and the audio is waiting to be sent,
 * which is the worst moment to learn that the free notes ran out.
 *
 * Null when the plan is not known: the server is the one that decides, and a
 * status that failed to load must not stop a paying doctor from recording.
 */
export function newVisitRefusal(plan: PlanAccess | null | undefined): PlanRefusalCode | null {
  if (!plan || plan.access.level === 'full') return null;
  if (plan.access.reason === 'trial_ended') return 'trial_ended';
  if (plan.access.reason === 'lapsed') return 'subscription_inactive';
  return 'subscription_required';
}

// --- announcements -----------------------------------------------------------
// The API client says when a request was refused for the plan, and when a note
// was saved; the shell listens. Kept here, not in the client, so the pieces
// that only need the rule do not import the network layer.

export interface PlanRefusal {
  code: PlanRefusalCode;
  /** False for a read: the standing notice covers it, and a dialog on every refused query would bury the screen. */
  acted: boolean;
  /**
   * The person just pressed the button this answers. It is answered every
   * time: a reason dismissed a minute ago is kept quiet for work going on in
   * the background, but a button that then does nothing looks broken.
   */
  asked?: boolean;
}
type RefusalListener = (refusal: PlanRefusal) => void;
type UsageListener = () => void;

const refusalListeners = new Set<RefusalListener>();
const usageListeners = new Set<UsageListener>();

function each<T extends (...args: never[]) => void>(listeners: Set<T>, call: (listener: T) => void): void {
  for (const listener of listeners) {
    try {
      call(listener);
    } catch {
      // A broken listener must not turn a refusal into an unhandled rejection
      // inside whatever request happened to meet it.
    }
  }
}

export function onPlanRefused(listener: RefusalListener): () => void {
  refusalListeners.add(listener);
  return () => refusalListeners.delete(listener);
}

export function announcePlanRefused(refusal: PlanRefusal): void {
  each(refusalListeners, (listener) => listener(refusal));
}

/** A note was saved, so the count of free notes left has changed. */
export function onPlanUsageChanged(listener: UsageListener): () => void {
  usageListeners.add(listener);
  return () => usageListeners.delete(listener);
}

export function announcePlanUsageChanged(): void {
  each(usageListeners, (listener) => listener());
}
