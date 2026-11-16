import { adminPool } from '../db.js';
import { config } from '../config.js';
import {
  accessRefusal,
  decideAccess,
  TRIAL_AI_REQUESTS_PER_NOTE,
  type AccessFacts,
  type AccountAccess,
} from './access-rule.js';

// The account's access, read from the database. The rule itself, and why it is
// what it is, is in access-rule.ts, which reads nothing.
export * from './access-rule.js';

/** Ledger rows that count: what was used, and what is held for a note being saved now. */
export const COUNTED_USAGE = `(e.status='consumed' OR (e.status='reserved' AND e.reserved_until>now()))`;

export interface AccountRow {
  platform_role: string | null;
  status: string | null;
  plan_key: string | null;
  current_period_start: Date | null;
  clinic_status?: string | null;
  clinic_plan_key?: string | null;
  clinic_period_start?: Date | null;
}

/**
 * The clinic plan seat the account `u` holds, as columns c.clinic_*.
 *
 * Every active member who is not staff takes a seat: the owner first, then in
 * the order they joined. The first `seats` of them are covered. A clinician
 * in two clinics takes the seat that is paid for, if either is.
 */
export const CLINIC_SEAT_JOIN = `
    LEFT JOIN LATERAL (
      SELECT ps.status AS clinic_status, ps.plan_key AS clinic_plan_key, ps.current_period_start AS clinic_period_start,
             ps.practice_id AS clinic_practice_id
        FROM public.practice_members me
        JOIN public.practice_subscriptions ps ON ps.practice_id = me.practice_id
       WHERE me.user_id = u.id AND me.is_active AND me.role <> 'staff'
         AND ps.seats >= (
           SELECT r.seat FROM (
             SELECT o.user_id,
                    row_number() OVER (ORDER BY (o.role = 'owner') DESC, o.joined_at, o.user_id) AS seat
               FROM public.practice_members o
              WHERE o.practice_id = me.practice_id AND o.is_active AND o.role <> 'staff'
           ) r WHERE r.user_id = me.user_id)
       ORDER BY (ps.status = 'active') DESC, ps.current_period_start DESC NULLS LAST
       LIMIT 1
    ) c ON true`;

/** The account columns the rule reads; one query, shared with the note ledger. */
export const ACCOUNT_FACTS_SQL = `
  SELECT u.platform_role, s.status, s.plan_key, s.current_period_start,
         c.clinic_status, c.clinic_plan_key, c.clinic_period_start
    FROM public.users u
    LEFT JOIN public.gptdoc_subscriptions s ON s.user_id = u.id
    ${CLINIC_SEAT_JOIN}
   WHERE u.id = $1`;

export function factsFor(row: AccountRow, now: Date): AccessFacts {
  return {
    platformRole: row.platform_role,
    subscription: row.status && row.plan_key
      ? { status: row.status, planKey: row.plan_key, currentPeriodStart: row.current_period_start }
      : null,
    clinicSeat: row.clinic_status && row.clinic_plan_key
      ? { status: row.clinic_status, planKey: row.clinic_plan_key, currentPeriodStart: row.clinic_period_start ?? null }
      : null,
    trialNoteLimit: config.TRIAL_NOTE_LIMIT,
    pastDueGraceDays: config.BILLING_PAST_DUE_GRACE_DAYS,
    notesUsed: 0,
    capReachedAt: null,
    now,
  };
}

export async function accountAccess(userId: string, now: Date = new Date()): Promise<AccountAccess> {
  const account = await adminPool.query<AccountRow>(ACCOUNT_FACTS_SQL, [userId]);
  const row = account.rows[0];
  if (!row) return { level: 'none', reason: 'no_plan', trial: null, paymentDueBy: null };

  const facts = factsFor(row, now);
  // Most requests come from paying accounts; the ledger is read only for the
  // rest, and only when a trial is on offer at all.
  const settled = decideAccess(facts);
  if (settled.reason !== 'trial') return settled;

  const usage = await adminPool.query<{ used: number; cap_reached_at: Date | null }>(
    `WITH counted AS (
       SELECT e.created_at, sum(e.units) OVER (ORDER BY e.created_at, e.id) AS running
         FROM public.gptdoc_usage_events e
        WHERE e.user_id = $1 AND e.usage_type = 'ai_note' AND ${COUNTED_USAGE}
     )
     SELECT COALESCE((SELECT max(running) FROM counted), 0)::int AS used,
            (SELECT min(created_at) FROM counted WHERE running >= $2) AS cap_reached_at`,
    [userId, config.TRIAL_NOTE_LIMIT],
  );
  return decideAccess({
    ...facts,
    notesUsed: usage.rows[0]?.used ?? 0,
    capReachedAt: usage.rows[0]?.cap_reached_at ?? null,
  });
}

/**
 * Counts one model call against a trial's allowance. False when it is used up.
 *
 * One statement, so two calls arriving together cannot both read the same
 * total and both be let through by much: the allowance is a ceiling on cost,
 * and a call or two over it is not what it is there to stop.
 */
export async function meterTrialAiRequest(userId: string, noteLimit: number): Promise<boolean> {
  const { rowCount } = await adminPool.query(
    `INSERT INTO public.gptdoc_usage_events (user_id, plan_key, usage_type, units, status, consumed_at)
     SELECT $1, 'trial', 'ai_request', 1, 'consumed', now()
      WHERE (SELECT COALESCE(sum(e.units), 0)
               FROM public.gptdoc_usage_events e
              WHERE e.user_id = $1 AND e.usage_type = 'ai_request' AND e.status = 'consumed') < $2`,
    [userId, noteLimit * TRIAL_AI_REQUESTS_PER_NOTE],
  );
  return rowCount === 1;
}

/** Whether a trial still has model calls left. True for every other account. Counts nothing. */
export async function aiAllowanceRemains(userId: string, access: AccountAccess): Promise<boolean> {
  if (access.reason !== 'trial' || !access.trial) return true;
  const { rows } = await adminPool.query<{ used: number }>(
    `SELECT COALESCE(sum(e.units), 0)::int AS used
       FROM public.gptdoc_usage_events e
      WHERE e.user_id = $1 AND e.usage_type = 'ai_request' AND e.status = 'consumed'`,
    [userId],
  );
  return (rows[0]?.used ?? 0) < access.trial.noteLimit * TRIAL_AI_REQUESTS_PER_NOTE;
}

/**
 * What each of these accounts may do, for a list of them: two queries however
 * many accounts, and the same rule every request is decided by. For the
 * administrator's screens, which show a page of accounts at a time.
 */
export async function accessForAccounts(
  userIds: readonly string[],
  now: Date = new Date(),
): Promise<Map<string, AccountAccess>> {
  const decided = new Map<string, AccountAccess>();
  if (userIds.length === 0) return decided;
  const [accounts, usage] = await Promise.all([
    adminPool.query<AccountRow & { id: string }>(
      `SELECT u.id, u.platform_role, s.status, s.plan_key, s.current_period_start,
              c.clinic_status, c.clinic_plan_key, c.clinic_period_start
         FROM public.users u
         LEFT JOIN public.gptdoc_subscriptions s ON s.user_id = u.id
         ${CLINIC_SEAT_JOIN}
        WHERE u.id = ANY($1::uuid[])`,
      [userIds],
    ),
    adminPool.query<{ user_id: string; used: number; cap_reached_at: Date | null }>(
      `WITH counted AS (
         SELECT e.user_id, e.created_at,
                sum(e.units) OVER (PARTITION BY e.user_id ORDER BY e.created_at, e.id) AS running
           FROM public.gptdoc_usage_events e
          WHERE e.user_id = ANY($1::uuid[]) AND e.usage_type = 'ai_note' AND ${COUNTED_USAGE}
       )
       SELECT user_id, max(running)::int AS used,
              min(created_at) FILTER (WHERE running >= $2) AS cap_reached_at
         FROM counted GROUP BY user_id`,
      [userIds, config.TRIAL_NOTE_LIMIT],
    ),
  ]);
  const used = new Map(usage.rows.map((row) => [row.user_id, row]));
  for (const row of accounts.rows) {
    const ledger = used.get(row.id);
    decided.set(row.id, decideAccess({
      ...factsFor(row, now),
      notesUsed: ledger?.used ?? 0,
      capReachedAt: ledger?.cap_reached_at ?? null,
    }));
  }
  return decided;
}

export type AiRefusal = { status: 402; body: { error: string; code: string } };

/** Whether this account may use the model at all. Null means it may. Counts nothing. */
export function aiEntryRefusal(access: AccountAccess): AiRefusal | null {
  return access.level === 'full' ? null : { status: 402, body: accessRefusal(access) };
}

/**
 * Counts the call that is about to be paid for, when the account is on a
 * trial. Null means go ahead. Asked last, after everything that could refuse
 * the request for another reason, so only calls that leave are counted.
 */
export async function aiSpendRefusal(userId: string, access: AccountAccess): Promise<AiRefusal | null> {
  if (access.reason !== 'trial' || !access.trial) return null;
  if (await meterTrialAiRequest(userId, access.trial.noteLimit)) return null;
  return {
    status: 402,
    body: {
      code: 'trial_ai_allowance_used',
      error: 'This trial has used its allowance of AI requests. Subscribe to keep using the scribe.',
    },
  };
}

/**
 * Whether this account may spend on a model call, and the count of it when the
 * account is on a trial. Null means go ahead.
 *
 * Every route that reaches the paid gateway asks this, or its two halves. A
 * route that did not was open to any signed-in account, subscribed or not:
 * transcription takes no patient at all, and neither do the functions that
 * need no encounter consent.
 */
export async function aiAccessRefusal(userId: string): Promise<AiRefusal | null> {
  const access = await accountAccess(userId);
  return aiEntryRefusal(access) ?? (await aiSpendRefusal(userId, access));
}

/** For code that throws its refusals instead of answering them itself. */
export class AiAccessError extends Error {
  readonly status = 402;
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export async function assertAiAccess(userId: string): Promise<void> {
  const refusal = await aiAccessRefusal(userId);
  if (refusal) throw new AiAccessError(refusal.body.code, refusal.body.error);
}
