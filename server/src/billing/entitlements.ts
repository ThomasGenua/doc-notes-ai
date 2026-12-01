import { randomUUID } from 'node:crypto';
import { adminPool } from '../db.js';
import { ACCOUNT_FACTS_SQL, CLINIC_PLAN, COUNTED_USAGE, decideAccess, factsFor, type AccountRow } from './access.js';

export type UsageType = 'ai_note' | 'transcription_second';

export type UsageReservation =
  | {
      allowed: true;
      id: string;
      planKey: string;
      used: number;
      limit: number | null;
    }
  | {
      allowed: false;
      planKey: string;
      used: number;
      limit: number;
    };

const NO_PLAN: UsageReservation = { allowed: false, planKey: 'none', used: 0, limit: 0 };

/**
 * Atomically reserves plan capacity for one outbound paid-provider request.
 *
 * Who may reserve is the same rule that opens the chart (billing/access.ts):
 * a subscription that is paid for, or inside the grace period after a failed
 * renewal, or a seat on a clinic plan, reserves against its plan's monthly limit. An account that has never
 * subscribed reserves notes against its trial, counted for the life of the
 * account and not per month. Every other state is denied.
 */
export async function reserveUsage(
  userId: string,
  usageType: UsageType,
  units: number,
): Promise<UsageReservation> {
  const requested = Math.max(1, Math.ceil(units));
  const client = await adminPool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [
      userId,
      usageType,
    ]);
    const settle = async (reservation: UsageReservation): Promise<UsageReservation> => {
      await client.query('COMMIT');
      return reservation;
    };
    const reserve = async (planKey: string, used: number, limit: number | null): Promise<UsageReservation> => {
      const id = randomUUID();
      await client.query(
        `INSERT INTO public.gptdoc_usage_events
           (id,user_id,plan_key,usage_type,units,status,reserved_until)
         VALUES ($1,$2,$3,$4,$5,'reserved',now()+interval '15 minutes')`,
        [id, userId, planKey, usageType, requested],
      );
      return settle({ allowed: true, id, planKey, used, limit });
    };

    const account = (await client.query<AccountRow>(ACCOUNT_FACTS_SQL, [userId])).rows[0];
    if (!account) return await settle(NO_PLAN);
    // The administrator role opens the admin screens; it is not a plan. An
    // administrator who writes a note is counted like any other account.
    const facts = { ...factsFor(account, new Date()), platformRole: null };

    const decided = decideAccess(facts).reason;
    if (decided === 'subscription' || decided === 'clinic') {
      // A clinic seat reserves against the clinic plan's limits; the usage is
      // still the clinician's own. The plan row must exist, but `is_active`
      // only decides what is for sale: a retained plan (pro_yearly after
      // migration 0115) still serves the subscribers already on it.
      const planKey = decided === 'clinic' ? CLINIC_PLAN : account.plan_key;
      const { rows } = await client.query<{ plan_key: string; usage_limit: number | null; used: number }>(
        `SELECT p.key AS plan_key,
                CASE WHEN $2='ai_note' THEN p.monthly_note_limit
                     ELSE p.monthly_audio_minutes * 60
                END AS usage_limit,
                COALESCE((
                  SELECT sum(e.units)::int
                    FROM public.gptdoc_usage_events e
                   WHERE e.user_id=$1
                     AND e.usage_type=$2
                     AND e.created_at >= date_trunc('month',now())
                     AND ${COUNTED_USAGE}
                ),0)::int AS used
           FROM public.gptdoc_plans p
          WHERE p.key=$3`,
        [userId, usageType, planKey],
      );
      const plan = rows[0];
      if (!plan) return await settle(NO_PLAN);
      if (plan.usage_limit !== null && plan.used + requested > plan.usage_limit) {
        return await settle({ allowed: false, planKey: plan.plan_key, used: plan.used, limit: plan.usage_limit });
      }
      return await reserve(plan.plan_key, plan.used, plan.usage_limit);
    }

    // The trial counts notes and nothing else. Under the same lock, so two
    // notes saved together cannot both take the last free one.
    if (usageType !== 'ai_note') return await settle(NO_PLAN);
    const { rows } = await client.query<{ used: number }>(
      `SELECT COALESCE(sum(e.units),0)::int AS used
         FROM public.gptdoc_usage_events e
        WHERE e.user_id=$1 AND e.usage_type='ai_note' AND ${COUNTED_USAGE}`,
      [userId],
    );
    const used = rows[0]?.used ?? 0;
    const access = decideAccess({ ...facts, notesUsed: used });
    if (!access.trial) return await settle(NO_PLAN);
    const limit = access.trial.noteLimit;
    if (access.reason !== 'trial' || used + requested > limit) {
      return await settle({ allowed: false, planKey: 'trial', used, limit });
    }
    return await reserve('trial', used, limit);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function consumeUsage(id: string): Promise<void> {
  await adminPool.query(
    `UPDATE public.gptdoc_usage_events
        SET status='consumed',consumed_at=now(),updated_at=now()
      WHERE id=$1 AND status='reserved'`,
    [id],
  );
}

export async function releaseUsage(id: string): Promise<void> {
  await adminPool.query(
    `UPDATE public.gptdoc_usage_events
        SET status='released',consumed_at=NULL,updated_at=now()
      WHERE id=$1 AND status IN ('reserved','consumed')`,
    [id],
  );
}

export function planLimitMessage(usageType: UsageType): string {
  return usageType === 'ai_note'
    ? 'An active GPTDoc subscription is required for AI notes, or you have reached this month\'s note limit.'
    : 'An active GPTDoc subscription is required for transcription, or you have reached this month\'s transcription limit.';
}
