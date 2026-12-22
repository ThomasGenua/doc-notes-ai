import type Stripe from 'stripe';
import { adminPool } from '../db.js';
import { planKeyForStripePrice } from './plans.js';
import { clinicPriceId, monthlyPriceId, staffPriceId, yearlyPriceId } from './stripe.js';

/**
 * Writes a Stripe subscription onto the account it belongs to.
 *
 * The caller hands over the subscription as Stripe holds it now, fetched after
 * the event arrived, not the copy inside the event. Events are delivered more
 * than once and out of order, and a "payment failed" that arrives after the
 * retry succeeded must not take access away again.
 *
 *   synced         the account now shows this subscription.
 *   ignored_stale  the account has a different subscription that is active,
 *                  and this one may not replace it (see the statement below).
 *   unknown_user   no account could be found for it.
 *   unknown_price  it is for a price this deployment does not sell.
 *   conflict       its customer or subscription is already on another account.
 *   unknown_practice  a clinic plan or office staff seats naming no practice that exists.
 *   duplicate_subscription  the account or clinic now has two subscriptions for
 *                  the same thing, both active and both renewing: it is charged
 *                  twice. It keeps its access. Somebody has to cancel one.
 */
export type SyncOutcome = 'synced' | 'ignored_stale' | 'unknown_user' | 'unknown_price' | 'conflict' | 'unknown_practice' | 'duplicate_subscription';

/** What a write below answers: whether the row now shows this subscription, and whether another one was being paid for. */
interface Written { written: number; second: boolean }
const outcomeOf = (row: Written | undefined): SyncOutcome =>
  row?.second ? 'duplicate_subscription' : row?.written === 1 ? 'synced' : 'ignored_stale';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Period bounds moved from the subscription to its items in newer API versions; read either. */
function period(subscription: Stripe.Subscription): { start: number | null; end: number | null } {
  const item = subscription.items?.data?.[0] as { current_period_start?: number; current_period_end?: number } | undefined;
  const legacy = subscription as unknown as { current_period_start?: number; current_period_end?: number };
  return {
    start: item?.current_period_start ?? legacy.current_period_start ?? null,
    end: item?.current_period_end ?? legacy.current_period_end ?? null,
  };
}

async function accountFor(subscription: Stripe.Subscription, customerId: string, hintedUserId: string | null): Promise<string | null> {
  // The account's id was written into the subscription's metadata by this
  // server when checkout was opened; only the secret key can set it. The hint
  // is the checkout session's reference, for a subscription that has none.
  for (const candidate of [subscription.metadata?.['user_id'], hintedUserId]) {
    if (!candidate || !UUID.test(candidate)) continue;
    const { rows } = await adminPool.query<{ id: string }>('SELECT id FROM public.users WHERE id = $1', [candidate]);
    if (rows[0]) return rows[0].id;
  }
  const { rows } = await adminPool.query<{ user_id: string }>(
    'SELECT user_id FROM public.gptdoc_subscriptions WHERE stripe_customer_id = $1',
    [customerId],
  );
  return rows[0]?.user_id ?? null;
}

export async function syncSubscription(
  subscription: Stripe.Subscription,
  hintedUserId: string | null = null,
): Promise<SyncOutcome> {
  const customerId = typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id;
  const priceId = subscription.items?.data?.[0]?.price?.id ?? null;
  const clinicPrice = clinicPriceId();
  if (priceId && clinicPrice && priceId === clinicPrice) return syncPracticeSubscription(subscription, customerId, priceId, CLINIC_PLAN_TABLE);
  const staffPrice = staffPriceId();
  if (priceId && staffPrice && priceId === staffPrice) return syncPracticeSubscription(subscription, customerId, priceId, STAFF_SEATS_TABLE);
  // A price this deployment does not sell grants nothing. It is reported, so
  // an operator who changed prices in Stripe and not here can see why.
  const planKey = planKeyForStripePrice(priceId, monthlyPriceId(), yearlyPriceId());
  if (!planKey) return 'unknown_price';

  const userId = await accountFor(subscription, customerId, hintedUserId);
  // Over, or ending: what Stripe says about a subscription after its account was
  // deleted (close-account.ts). It charges nothing more, so it is nobody's to fix.
  if (!userId) return subscription.cancel_at_period_end || subscription.status === 'canceled' || subscription.status === 'incomplete_expired' ? 'ignored_stale' : 'unknown_user';

  const { start, end } = period(subscription);
  try {
    // An account's row follows one subscription. Another one may take its
    // place unless the one on file is active and the newcomer is not active,
    // is ending while the one on file goes on, or belongs to a different
    // Stripe customer:
    //
    //   * a clinician who cancelled and subscribed again has two, and the
    //     ended one's late events must not overwrite the one being paid for;
    //   * one who was charged twice and cancels one of them keeps the other:
    //     followed to its end, the cancelled one would close a paid account;
    //   * a payment made by somebody else and pointed at this account must
    //     not replace, and later cancel, a subscription its owner is paying.
    //
    // A row with no Stripe subscription on it (seeded, or from before billing
    // was connected) is always replaced.
    //
    // Whichever of them the row follows, two that are both active and both
    // renewing are one person charged twice, and it is reported: checkout is
    // not opened for an account that has a plan, but two pages opened before
    // either was paid can both be.
    const { rows } = await adminPool.query<Written>(
      `WITH on_file AS (
         SELECT stripe_subscription_id FROM public.gptdoc_subscriptions
          WHERE user_id = $1 AND status = 'active' AND NOT COALESCE(cancel_at_period_end, false)
       ), written AS (
       INSERT INTO public.gptdoc_subscriptions AS s
         (user_id, plan_key, stripe_customer_id, stripe_subscription_id, stripe_price_id, status,
          current_period_start, current_period_end, cancel_at_period_end, canceled_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7), to_timestamp($8), $9, to_timestamp($10), now())
       ON CONFLICT (user_id) DO UPDATE SET
         plan_key = EXCLUDED.plan_key,
         stripe_customer_id = EXCLUDED.stripe_customer_id,
         stripe_subscription_id = EXCLUDED.stripe_subscription_id,
         stripe_price_id = EXCLUDED.stripe_price_id,
         status = EXCLUDED.status,
         current_period_start = EXCLUDED.current_period_start,
         current_period_end = EXCLUDED.current_period_end,
         cancel_at_period_end = EXCLUDED.cancel_at_period_end,
         canceled_at = EXCLUDED.canceled_at,
         updated_at = now()
       WHERE NOT (s.stripe_subscription_id IS NOT NULL
                  AND s.stripe_subscription_id <> EXCLUDED.stripe_subscription_id
                  AND s.status = 'active'
                  AND (EXCLUDED.status <> 'active'
                       OR (EXCLUDED.cancel_at_period_end AND NOT s.cancel_at_period_end)
                       OR s.stripe_customer_id IS DISTINCT FROM EXCLUDED.stripe_customer_id))
       RETURNING 1
       )
       SELECT (SELECT count(*)::int FROM written) AS written,
              ($6::text = 'active' AND NOT $9::boolean
                AND EXISTS (SELECT 1 FROM on_file WHERE stripe_subscription_id <> $4::text)) AS second`,
      [
        userId,
        planKey,
        customerId,
        subscription.id,
        priceId,
        subscription.status,
        start,
        end,
        subscription.cancel_at_period_end ?? false,
        subscription.canceled_at ?? null,
      ],
    );
    return outcomeOf(rows[0]);
  } catch (error) {
    // The customer or the subscription is recorded against another account.
    // Retrying cannot change that; it is reported for an operator to resolve.
    if ((error as { code?: string }).code === '23505') return 'conflict';
    throw error;
  }
}

/**
 * The two subscriptions a practice can hold: its clinic plan (a seat per
 * clinician) and its office staff seats. Same shape, same rules; a fixed pair,
 * so the table name in the statements below is never anything a caller sent.
 */
interface PracticeTable { table: 'practice_subscriptions' | 'practice_staff_subscriptions'; planKey: 'clinic_monthly' | 'clinic_staff_monthly' }
const CLINIC_PLAN_TABLE: PracticeTable = { table: 'practice_subscriptions', planKey: 'clinic_monthly' };
const STAFF_SEATS_TABLE: PracticeTable = { table: 'practice_staff_subscriptions', planKey: 'clinic_staff_monthly' };

/**
 * A practice subscription's practice: from the metadata this server wrote at
 * checkout, or the customer on file for either of the practice's subscriptions
 * (it has one Stripe customer for both).
 */
async function practiceFor(subscription: Stripe.Subscription, customerId: string): Promise<string | null> {
  const candidate = subscription.metadata?.['practice_id'];
  if (candidate && UUID.test(candidate)) {
    const { rows } = await adminPool.query<{ id: string }>('SELECT id FROM public.practices WHERE id = $1', [candidate]);
    if (rows[0]) return rows[0].id;
  }
  const { rows } = await adminPool.query<{ practice_id: string }>(
    `SELECT practice_id FROM public.practice_subscriptions WHERE stripe_customer_id = $1
     UNION ALL
     SELECT practice_id FROM public.practice_staff_subscriptions WHERE stripe_customer_id = $1
     LIMIT 1`,
    [customerId],
  );
  return rows[0]?.practice_id ?? null;
}

/**
 * Writes a clinic plan, or a practice's office staff seats, onto its practice.
 * The same rules as an account's own subscription: fetched from Stripe, and an
 * active one is not replaced by one that has ended, is ending, or is paid for
 * by a different customer. The number of seats is the subscription's quantity,
 * which the owner changes in Stripe's portal.
 */
async function syncPracticeSubscription(
  subscription: Stripe.Subscription,
  customerId: string,
  priceId: string,
  target: PracticeTable,
): Promise<SyncOutcome> {
  const practiceId = await practiceFor(subscription, customerId);
  if (!practiceId) return 'unknown_practice';
  const purchasedBy = subscription.metadata?.['purchased_by'];
  const seats = Math.min(500, Math.max(1, Math.floor(subscription.items?.data?.[0]?.quantity ?? 1)));
  const { start, end } = period(subscription);
  try {
    const { rows } = await adminPool.query<Written>(
      `WITH on_file AS (
         SELECT stripe_subscription_id FROM public.${target.table}
          WHERE practice_id = $1 AND status = 'active' AND NOT COALESCE(cancel_at_period_end, false)
       ), written AS (
       INSERT INTO public.${target.table} AS s
         (practice_id, plan_key, seats, purchased_by, stripe_customer_id, stripe_subscription_id, stripe_price_id, status,
          current_period_start, current_period_end, cancel_at_period_end, canceled_at, updated_at)
       VALUES ($1, '${target.planKey}', $2, (SELECT id FROM public.users WHERE id::text = $3), $4, $5, $6, $7,
               to_timestamp($8), to_timestamp($9), $10, to_timestamp($11), now())
       ON CONFLICT (practice_id) DO UPDATE SET
         seats = EXCLUDED.seats,
         purchased_by = COALESCE(EXCLUDED.purchased_by, s.purchased_by),
         stripe_customer_id = EXCLUDED.stripe_customer_id,
         stripe_subscription_id = EXCLUDED.stripe_subscription_id,
         stripe_price_id = EXCLUDED.stripe_price_id,
         status = EXCLUDED.status,
         current_period_start = EXCLUDED.current_period_start,
         current_period_end = EXCLUDED.current_period_end,
         cancel_at_period_end = EXCLUDED.cancel_at_period_end,
         canceled_at = EXCLUDED.canceled_at,
         updated_at = now()
       WHERE NOT (s.stripe_subscription_id IS NOT NULL
                  AND s.stripe_subscription_id <> EXCLUDED.stripe_subscription_id
                  AND s.status = 'active'
                  AND (EXCLUDED.status <> 'active'
                       OR (EXCLUDED.cancel_at_period_end AND NOT s.cancel_at_period_end)
                       OR s.stripe_customer_id IS DISTINCT FROM EXCLUDED.stripe_customer_id))
       RETURNING 1
       )
       SELECT (SELECT count(*)::int FROM written) AS written,
              ($7::text = 'active' AND NOT $10::boolean
                AND EXISTS (SELECT 1 FROM on_file WHERE stripe_subscription_id <> $5::text)) AS second`,
      [
        practiceId,
        seats,
        purchasedBy && UUID.test(purchasedBy) ? purchasedBy : null,
        customerId,
        subscription.id,
        priceId,
        subscription.status,
        start,
        end,
        subscription.cancel_at_period_end ?? false,
        subscription.canceled_at ?? null,
      ],
    );
    return outcomeOf(rows[0]);
  } catch (error) {
    if ((error as { code?: string }).code === '23505') return 'conflict';
    throw error;
  }
}
