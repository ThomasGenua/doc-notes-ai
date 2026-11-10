import type Stripe from 'stripe';
import { adminPool } from '../db.js';
import { planKeyForStripePrice } from './plans.js';
import { monthlyPriceId, yearlyPriceId } from './stripe.js';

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
 */
export type SyncOutcome = 'synced' | 'ignored_stale' | 'unknown_user' | 'unknown_price' | 'conflict';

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
  // A price this deployment does not sell grants nothing. It is reported, so
  // an operator who changed prices in Stripe and not here can see why.
  const planKey = planKeyForStripePrice(priceId, monthlyPriceId(), yearlyPriceId());
  if (!planKey) return 'unknown_price';

  const userId = await accountFor(subscription, customerId, hintedUserId);
  if (!userId) return 'unknown_user';

  const { start, end } = period(subscription);
  try {
    // An account's row follows one subscription. Another one may take its
    // place unless the one on file is active and the newcomer either is not
    // active or belongs to a different Stripe customer:
    //
    //   * a clinician who cancelled and subscribed again has two, and the
    //     ended one's late events must not overwrite the one being paid for;
    //   * a payment made by somebody else and pointed at this account must
    //     not replace, and later cancel, a subscription its owner is paying.
    //
    // A row with no Stripe subscription on it (seeded, or from before billing
    // was connected) is always replaced.
    const { rowCount } = await adminPool.query(
      `INSERT INTO public.gptdoc_subscriptions AS s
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
                       OR s.stripe_customer_id IS DISTINCT FROM EXCLUDED.stripe_customer_id))`,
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
    return rowCount === 1 ? 'synced' : 'ignored_stale';
  } catch (error) {
    // The customer or the subscription is recorded against another account.
    // Retrying cannot change that; it is reported for an operator to resolve.
    if ((error as { code?: string }).code === '23505') return 'conflict';
    throw error;
  }
}
