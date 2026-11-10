import { isPaidSubscriptionStatus } from './plans.js';

/**
 * What an account may do, decided from its subscription and its trial.
 *
 *   full       an active subscription, a subscription whose renewal failed
 *              within the grace period, or a trial with free notes left.
 *   finishing  the trial's notes are used up, less than two weeks ago. What was
 *              started can still be edited, signed and filed. No new notes and
 *              no model calls.
 *   read_only  the trial ended longer ago than that, or a subscription that was
 *              once paid for is no longer active. Everything written stays
 *              readable; nothing new can be written.
 *   none       never subscribed and no trial on offer. Refused, as before.
 *
 * WHY A LAPSED ACCOUNT CAN STILL READ
 *
 * These are a clinician's patient records. Refusing every read the moment a
 * subscription ends would lock a doctor out of charts over a billing problem.
 * Paying is what lets an account write and use the model; reading back what it
 * already wrote is not withheld.
 *
 * WHY THE TRIAL HAS A FINISHING WINDOW
 *
 * The cap is on notes created. Without a window, the last free note could be
 * created and then never edited or signed, which leaves a draft in a chart that
 * nobody can complete.
 */
export type AccessLevel = 'full' | 'finishing' | 'read_only' | 'none';
export type AccessReason = 'superadmin' | 'subscription' | 'trial' | 'trial_ended' | 'lapsed' | 'no_plan';

export interface TrialState {
  noteLimit: number;
  notesUsed: number;
  notesLeft: number;
  /** When the last free note was written. Null while notes remain. */
  endedAt: string | null;
  /** Until when what was started can still be finished. Null while notes remain. */
  finishUntil: string | null;
}

export interface AccountAccess {
  level: AccessLevel;
  reason: AccessReason;
  trial: TrialState | null;
  /**
   * Set while a failed renewal is inside its grace period: access is full, and
   * ends on this date unless the payment goes through.
   */
  paymentDueBy: string | null;
}

export const TRIAL_FINISHING_DAYS = 14;
/**
 * Model calls a trial may make for each free note: transcription segments,
 * live drafts, the note itself and its revisions.
 *
 * A live draft is made at most every 25 seconds of speech, so an hour-long
 * visit makes about 150 calls and a fifteen-minute one about 40. Generous for
 * real visits, and a ceiling on what an account that never saves a note costs.
 */
export const TRIAL_AI_REQUESTS_PER_NOTE = 200;

const DAY_MS = 86_400_000;
const PAID_PLANS = new Set(['pro_monthly', 'pro_yearly']);
/** A checkout that was opened and never paid for is not a subscription. */
const NEVER_ESTABLISHED = new Set(['incomplete', 'incomplete_expired']);

export interface SubscriptionFacts {
  status: string;
  planKey: string;
  /** Start of the current billing period. For a failed renewal, the unpaid one. */
  currentPeriodStart: Date | null;
}

export interface AccessFacts {
  platformRole: string | null;
  subscription: SubscriptionFacts | null;
  trialNoteLimit: number;
  pastDueGraceDays: number;
  notesUsed: number;
  /** When the note that used up the trial was written. */
  capReachedAt: Date | null;
  now: Date;
}

/** The rule itself, with nothing read from anywhere. */
export function decideAccess(facts: AccessFacts): AccountAccess {
  const settled = { trial: null, paymentDueBy: null } as const;
  if (facts.platformRole === 'superadmin') return { level: 'full', reason: 'superadmin', ...settled };

  const subscription = facts.subscription && PAID_PLANS.has(facts.subscription.planKey) ? facts.subscription : null;
  if (subscription && isPaidSubscriptionStatus(subscription.status)) {
    return { level: 'full', reason: 'subscription', ...settled };
  }
  if (subscription?.status === 'past_due' && subscription.currentPeriodStart && facts.pastDueGraceDays > 0) {
    const dueBy = new Date(subscription.currentPeriodStart.getTime() + facts.pastDueGraceDays * DAY_MS);
    if (facts.now.getTime() < dueBy.getTime()) {
      return { level: 'full', reason: 'subscription', trial: null, paymentDueBy: dueBy.toISOString() };
    }
  }
  if (subscription && !NEVER_ESTABLISHED.has(subscription.status)) {
    return { level: 'read_only', reason: 'lapsed', ...settled };
  }

  const noteLimit = facts.trialNoteLimit;
  if (noteLimit <= 0) return { level: 'none', reason: 'no_plan', ...settled };

  const notesUsed = Math.max(0, facts.notesUsed);
  if (notesUsed < noteLimit) {
    return {
      level: 'full',
      reason: 'trial',
      trial: { noteLimit, notesUsed, notesLeft: noteLimit - notesUsed, endedAt: null, finishUntil: null },
      paymentDueBy: null,
    };
  }
  // A ledger that says the cap was reached but not when is read as "just now":
  // the window is for finishing work, and guessing it already closed strands it.
  const endedAt = facts.capReachedAt ?? facts.now;
  const finishUntil = new Date(endedAt.getTime() + TRIAL_FINISHING_DAYS * DAY_MS);
  return {
    level: facts.now.getTime() < finishUntil.getTime() ? 'finishing' : 'read_only',
    reason: 'trial_ended',
    trial: {
      noteLimit,
      notesUsed,
      notesLeft: 0,
      endedAt: endedAt.toISOString(),
      finishUntil: finishUntil.toISOString(),
    },
    paymentDueBy: null,
  };
}

/** What a refused request is told, so the screen can say which of these it is. */
export function accessRefusal(access: Pick<AccountAccess, 'reason'>): { error: string; code: string } {
  if (access.reason === 'trial_ended') {
    return {
      code: 'trial_ended',
      error: 'Your free notes are used. Subscribe to keep documenting. What you wrote stays available to read.',
    };
  }
  if (access.reason === 'lapsed') {
    return {
      code: 'subscription_inactive',
      error: 'Your GPTDoc subscription is not active. Update billing to keep documenting. Your records stay available to read.',
    };
  }
  return { code: 'subscription_required', error: 'An active GPTDoc subscription is required.' };
}
