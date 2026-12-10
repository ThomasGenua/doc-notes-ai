import type Stripe from 'stripe';
import type { Executor } from '../db.js';
import { send, templates } from '../email/mailer.js';
import { lockBillingAccount } from './checkout.js';
import { isPaidSubscriptionStatus, PAID_PLAN_KEYS, planKeyForStripePrice, type GptdocPlanKey, type StripePrices } from './plans.js';

function idOf(value: string | { id: string } | null | undefined) {
  return typeof value === 'string' ? value : value?.id;
}

const timestamp = (value: number | null | undefined) => value == null ? null : new Date(value * 1000);

async function syncSubscription(tx: Executor, client: Stripe, prices: StripePrices, subscriptionId: string, customerId: string, linkedUser?: string) {
  const userId = linkedUser || (await tx.query<{ user_id: string }>(
    `SELECT user_id FROM public.gptdoc_subscriptions WHERE stripe_customer_id=$1 OR stripe_subscription_id=$2 LIMIT 1`,
    [customerId, subscriptionId])).rows[0]?.user_id;
  if (!userId) throw new Error('Unlinked Stripe subscription');
  await lockBillingAccount(tx, userId);
  const current = (await tx.query<{
    stripe_customer_id: string | null; stripe_subscription_id: string | null; stripe_price_id: string | null; plan_key: GptdocPlanKey;
  }>(`SELECT stripe_customer_id, stripe_subscription_id, stripe_price_id, plan_key
        FROM public.gptdoc_subscriptions WHERE user_id=$1`, [userId])).rows[0];
  if (current?.stripe_customer_id && current.stripe_customer_id !== customerId) return;

  // Deliveries may arrive out of order. Read Stripe's current state under the same
  // account lock as checkout, including when a former subscription sends a late event.
  const sub = current?.stripe_subscription_id && current.stripe_subscription_id !== subscriptionId
    ? (await client.subscriptions.list({ customer: customerId, status: 'all', limit: 1 })).data[0]
    : await client.subscriptions.retrieve(subscriptionId);
  if (!sub || sub.id !== subscriptionId || idOf(sub.customer) !== customerId) return;
  const item = sub.items.data[0];
  const price = item?.price.id;
  const existingPlan = current?.stripe_subscription_id === sub.id && current.stripe_price_id === price ? current.plan_key : null;
  const plan = planKeyForStripePrice(price, prices) ?? existingPlan;
  if (!plan || !PAID_PLAN_KEYS.includes(plan)) throw new Error('Unrecognized GPTDoc subscription price');

  const cancelDuringTrial = sub.status === 'trialing' && sub.cancel_at != null && sub.trial_end != null && sub.cancel_at <= sub.trial_end;
  await tx.query(
    `INSERT INTO public.gptdoc_subscriptions (
       user_id, plan_key, stripe_customer_id, stripe_subscription_id, stripe_price_id,
       status, current_period_start, current_period_end, cancel_at_period_end, canceled_at, trial_end
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (user_id) DO UPDATE SET
       plan_key=EXCLUDED.plan_key, stripe_customer_id=EXCLUDED.stripe_customer_id,
       stripe_subscription_id=EXCLUDED.stripe_subscription_id, stripe_price_id=EXCLUDED.stripe_price_id,
       status=EXCLUDED.status, current_period_start=EXCLUDED.current_period_start, current_period_end=EXCLUDED.current_period_end,
       cancel_at_period_end=EXCLUDED.cancel_at_period_end, canceled_at=EXCLUDED.canceled_at,
       trial_end=EXCLUDED.trial_end, updated_at=now()`,
    [userId, plan, customerId, sub.id, price, sub.status, timestamp(item?.current_period_start),
      timestamp(cancelDuringTrial ? sub.cancel_at : item?.current_period_end), sub.cancel_at_period_end || cancelDuringTrial,
      timestamp(sub.canceled_at), timestamp(sub.trial_end)]);
  return { sub, userId, plan, canceling: sub.cancel_at_period_end || cancelDuringTrial };
}

// Returns the account to notify for professional verification after the projection commits.
export async function processStripeEvent(tx: Executor, client: Stripe, prices: StripePrices, event: Stripe.Event, sendMail: typeof send) {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      const customer = idOf(session.customer);
      const id = idOf(session.subscription);
      if (session.mode !== 'subscription' || !customer || !id) return;
      const result = await syncSubscription(tx, client, prices, id, customer,
        session.metadata?.gptdoc_user_id || session.client_reference_id || undefined);
      if (result && isPaidSubscriptionStatus(result.sub.status)) return result.userId;
      return;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.trial_will_end': {
      const snapshot = event.data.object;
      const customer = idOf(snapshot.customer)!;
      const result = await syncSubscription(tx, client, prices, snapshot.id, customer, snapshot.metadata.gptdoc_user_id);
      if (!result || event.type !== 'customer.subscription.trial_will_end') return;
      const { sub, userId, plan, canceling } = result;
      const end = timestamp(sub.trial_end);
      if (sub.status !== 'trialing' || canceling || !end || end.getTime() <= Date.now() || sub.trial_end !== snapshot.trial_end) return;
      const { rows } = await tx.query<{ email: string }>('SELECT email FROM public.users WHERE id=$1', [userId]);
      if (!rows[0]) throw new Error('Missing billing recipient');
      // The invoice preview includes discounts, credits and applicable taxes.
      const next = await client.invoices.createPreview({ subscription: sub.id, customer });
      const body = templates.trialEnding(end, plan.startsWith('admin_'), plan.endsWith('_yearly'), next.amount_due, next.currency);
      await sendMail({ to: rows[0].email, ...body }, `gptdoc-trial-ending/${event.id}`);
      return;
    }
    case 'invoice.payment_failed': {
      const invoice = event.data.object;
      const customer = idOf(invoice.customer);
      // Older Stripe endpoint versions put the subscription directly on the invoice.
      const id = idOf(invoice.parent?.subscription_details?.subscription ?? (invoice as { subscription?: string }).subscription);
      if (!id || !customer) return;
      // A Stripe account can also issue invoices for customers outside GPTDoc.
      const { rows } = await tx.query<{ user_id: string }>('SELECT user_id FROM public.gptdoc_subscriptions WHERE stripe_customer_id=$1', [customer]);
      if (rows[0]) await syncSubscription(tx, client, prices, id, customer, rows[0].user_id);
      return;
    }
  }
}
