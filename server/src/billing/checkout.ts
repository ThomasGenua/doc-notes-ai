import type Stripe from 'stripe';
import { config } from '../config.js';
import { withoutActor, type Actor, type Executor } from '../db.js';
import { isManageableSubscriptionStatus, isPaidPlanKey, type GptdocPlanKey } from './plans.js';

interface BillingHistory {
  plan_key: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  status: string;
  trial_used_at: Date | null;
}

function hasPriorSubscription(row?: BillingHistory): boolean {
  return Boolean(row?.trial_used_at || (isPaidPlanKey(row?.plan_key)
    && (isManageableSubscriptionStatus(row.status) || row.status === 'canceled')));
}

function missingResource(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'resource_missing';
}

// Older checkout attempts could overwrite a canceled subscription with an incomplete row.
async function stripeHistory(client: Stripe, customer: string) {
  let used = false;
  for await (const sub of client.subscriptions.list({ customer, status: 'all', limit: 100 })) {
    if (isManageableSubscriptionStatus(sub.status)) return { used: true, manageable: true };
    if (sub.trial_start || sub.trial_end || sub.status === 'canceled') used = true;
  }
  return { used, manageable: false };
}

export async function availableTrialDays(row: BillingHistory | undefined, client: Stripe | null): Promise<number> {
  if (!config.BILLING_TRIAL_DAYS || hasPriorSubscription(row)) return 0;
  if (client && row?.stripe_customer_id) {
    try {
      if ((await stripeHistory(client, row.stripe_customer_id)).used) return 0;
    } catch (error) {
      if (!missingResource(error)) throw error;
    }
  }
  return config.BILLING_TRIAL_DAYS;
}

export async function lockBillingAccount(tx: Executor, userId: string) {
  await tx.query('SELECT id FROM public.users WHERE id=$1 FOR NO KEY UPDATE', [userId]);
}

async function pendingCheckout(client: Stripe, customer: string, userId: string, plan: string, price: string) {
  let pending: Stripe.Checkout.Session | undefined;
  for await (const session of client.checkout.sessions.list({ customer, status: 'open', limit: 100 })) {
    if (session.mode !== 'subscription' || session.client_reference_id !== userId) continue;
    if (!pending && session.url && session.metadata?.gptdoc_plan === plan && session.metadata.gptdoc_price_id === price) {
      pending = session;
    } else {
      // A plan switch must retire the old link before checking for completed subscriptions.
      await client.checkout.sessions.expire(session.id);
    }
  }
  return pending;
}

export async function startCheckout(client: Stripe, actor: Actor, plan: GptdocPlanKey, price: string) {
  return withoutActor(async tx => {
    await lockBillingAccount(tx, actor.userId);
    const { rows } = await tx.query<BillingHistory>(
      `SELECT plan_key, stripe_customer_id, stripe_subscription_id, status, trial_used_at
         FROM public.gptdoc_subscriptions WHERE user_id=$1`, [actor.userId]);
    const current = rows[0];
    let customer = current?.stripe_customer_id;
    if (customer) {
      try {
        if ((await client.customers.retrieve(customer)).deleted) customer = null;
      } catch (error) {
        if (!missingResource(error)) throw error;
        customer = null;
      }
    }
    let days = hasPriorSubscription(current) ? 0 : config.BILLING_TRIAL_DAYS;
    if (customer && current?.stripe_subscription_id && isManageableSubscriptionStatus(current.status)) {
      return { managed: true } as const;
    }
    if (!customer) {
      const created = await client.customers.create({ email: actor.email, metadata: { gptdoc_user_id: actor.userId } }, {
        idempotencyKey: `gptdoc-customer-${actor.userId}-${current?.stripe_customer_id ?? 'first'}`,
      });
      customer = created.id;
      await tx.query(
        `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status, stripe_customer_id)
         VALUES ($1,$2,'incomplete',$3) ON CONFLICT (user_id) DO UPDATE SET
           plan_key=EXCLUDED.plan_key, stripe_customer_id=EXCLUDED.stripe_customer_id, status='incomplete',
           stripe_subscription_id=NULL, stripe_price_id=NULL, trial_end=NULL, current_period_start=NULL,
           current_period_end=NULL, cancel_at_period_end=false, canceled_at=NULL, updated_at=now()`,
        [actor.userId, plan, customer]);
    }

    // Even a newly linked customer may be an idempotent replay after a transaction rollback.
    const pending = await pendingCheckout(client, customer, actor.userId, plan, price);
    const history = await stripeHistory(client, customer);
    if (history.used) {
      days = 0;
      if (!current?.trial_used_at) {
        await tx.query('UPDATE public.gptdoc_subscriptions SET trial_used_at=now() WHERE user_id=$1', [actor.userId]);
      }
    }
    if (pending && !history.manageable && pending.metadata?.gptdoc_trial_days === String(days)) return { url: pending.url };
    if (pending) await client.checkout.sessions.expire(pending.id);
    if (history.manageable) return { managed: true } as const;

    const metadata = { gptdoc_user_id: actor.userId, gptdoc_plan: plan };
    const session = await client.checkout.sessions.create({
      mode: 'subscription', customer, client_reference_id: actor.userId,
      payment_method_types: ['card'], payment_method_collection: 'always',
      line_items: [{ price, quantity: 1 }], allow_promotion_codes: true,
      success_url: `${config.APP_URL}/app?view=subscription&billing=success`,
      cancel_url: `${config.APP_URL}/app?view=subscription&billing=cancelled`,
      metadata: { ...metadata, gptdoc_price_id: price, gptdoc_trial_days: String(days) },
      subscription_data: {
        metadata,
        ...(days > 0 && {
          trial_period_days: days,
          trial_settings: { end_behavior: { missing_payment_method: 'cancel' } },
        }),
      },
    });
    return { url: session.url };
  });
}
