import { randomUUID } from 'node:crypto';
import { adminPool } from '../db.js';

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

/**
 * Atomically reserves plan capacity for one outbound paid-provider request.
 *
 * Active/trialing paid subscriptions use their configured plan. Every other
 * state fails back to the configured Free plan, so changing a Stripe state is
 * enough to change access and no feature contains its own hard-coded limits.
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

    const { rows } = await client.query<{
      plan_key: string;
      usage_limit: number | null;
      used: number;
    }>(
      `WITH subscription AS (
         SELECT CASE
                  WHEN s.status IN ('active','trialing') THEN s.plan_key
                  ELSE 'free'
                END AS plan_key
           FROM public.gptdoc_subscriptions s
          WHERE s.user_id=$1
       ),
       effective_plan AS (
         SELECT p.key,
                CASE
                  WHEN $2='ai_note' THEN p.monthly_note_limit
                  ELSE p.monthly_audio_minutes * 60
                END AS usage_limit
           FROM public.gptdoc_plans p
          WHERE p.key=COALESCE((SELECT plan_key FROM subscription),'free')
            AND p.is_active=true
       )
       SELECT ep.key AS plan_key,ep.usage_limit,
              COALESCE((
                SELECT sum(e.units)::int
                  FROM public.gptdoc_usage_events e
                 WHERE e.user_id=$1
                   AND e.usage_type=$2
                   AND e.created_at >= date_trunc('month',now())
                   AND (
                     e.status='consumed'
                     OR (e.status='reserved' AND e.reserved_until>now())
                   )
              ),0)::int AS used
         FROM effective_plan ep`,
      [userId, usageType],
    );

    const plan = rows[0];
    if (!plan) throw new Error('No active GPTDoc plan is configured');
    if (plan.usage_limit !== null && plan.used + requested > plan.usage_limit) {
      await client.query('COMMIT');
      return {
        allowed: false,
        planKey: plan.plan_key,
        used: plan.used,
        limit: plan.usage_limit,
      };
    }

    const id = randomUUID();
    await client.query(
      `INSERT INTO public.gptdoc_usage_events
         (id,user_id,plan_key,usage_type,units,status,reserved_until)
       VALUES ($1,$2,$3,$4,$5,'reserved',now()+interval '15 minutes')`,
      [id, userId, plan.plan_key, usageType, requested],
    );
    await client.query('COMMIT');
    return {
      allowed: true,
      id,
      planKey: plan.plan_key,
      used: plan.used,
      limit: plan.usage_limit,
    };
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
    ? 'You have reached this month\'s AI note limit. Upgrade your GPTDoc plan or wait until the next monthly period.'
    : 'You have reached this month\'s transcription limit. Upgrade your GPTDoc plan or wait until the next monthly period.';
}
