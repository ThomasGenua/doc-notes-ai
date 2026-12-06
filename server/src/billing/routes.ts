import express, { Router, type Express, type Request, type Response } from 'express';
import Stripe from 'stripe';
import type { PlatformRole } from '../authz/accountCapabilities.js';
import { config } from '../config.js';
import { adminPool } from '../db.js';
import { authenticate, limiter } from '../middleware.js';
import { checkoutIsConfigured, isManageableSubscriptionStatus, isPaidPlanKey, PAID_PLAN_KEYS, planKeyForStripePrice, plansForAccount, type StripePrices } from './plans.js';
import { notifyAdminsOfVerificationSubmission } from '../platform/notifyAdmins.js';

let stripeInstance: Stripe | null = null;

function stripe(): Stripe | null {
  if (!config.STRIPE_SECRET_KEY) return null;
  stripeInstance ??= new Stripe(config.STRIPE_SECRET_KEY);
  return stripeInstance;
}

function stripePrices(): StripePrices {
  return {
    pro_monthly: config.STRIPE_PRO_MONTHLY_PRICE_ID || config.STRIPE_PRO_PRICE_ID,
    pro_yearly: config.STRIPE_PRO_YEARLY_PRICE_ID,
    admin_monthly: config.STRIPE_ADMIN_MONTHLY_PRICE_ID,
    admin_yearly: config.STRIPE_ADMIN_YEARLY_PRICE_ID,
  };
}

export function stripeCheckoutConfigured(role: PlatformRole = 'doctor'): boolean {
  const prices = stripePrices();
  const [monthly, yearly] = plansForAccount(role);
  return checkoutIsConfigured(config.STRIPE_SECRET_KEY, config.STRIPE_WEBHOOK_SECRET, prices[monthly], prices[yearly]);
}

async function planKeyForPrice(priceId: string | null, subscriptionId: string, customerId: string, userId: string) {
  const mapped = planKeyForStripePrice(priceId, stripePrices());
  if (mapped) return mapped;
  // Renewals and cancellations of existing subscriptions retain their original Price.
  const existing = await adminPool.query<{ plan_key: string }>(
    `SELECT plan_key FROM public.gptdoc_subscriptions
      WHERE stripe_subscription_id = $1 AND stripe_customer_id = $2 AND user_id = $3
        AND stripe_price_id = $4 AND plan_key = ANY($5::text[])`,
    [subscriptionId, customerId, userId, priceId, PAID_PLAN_KEYS],
  );
  if (existing.rows[0]) return existing.rows[0].plan_key;
  throw new Error('Stripe price is not a configured GPTDoc plan');
}

function timestamp(value: number | null | undefined): Date | null {
  return value ? new Date(value * 1000) : null;
}

function isMissingStripeResource(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && error.code === 'resource_missing';
}

async function syncSubscription(subscription: Stripe.Subscription): Promise<void> {
  const item = subscription.items.data[0];
  const priceId = item?.price.id ?? null;
  const customerId = typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id;
  let userId = subscription.metadata.gptdoc_user_id;
  if (!userId) {
    const existing = await adminPool.query<{ user_id: string }>(
      `SELECT user_id FROM public.gptdoc_subscriptions
        WHERE stripe_customer_id = $1 OR stripe_subscription_id = $2 LIMIT 1`,
      [customerId, subscription.id],
    );
    userId = existing.rows[0]?.user_id;
  }
  if (!userId) throw new Error('Stripe subscription is not linked to a GPTDoc account');

  await adminPool.query(
    `INSERT INTO public.gptdoc_subscriptions (
       user_id, plan_key, stripe_customer_id, stripe_subscription_id,
       stripe_price_id, status, current_period_start, current_period_end,
       cancel_at_period_end, canceled_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
     ON CONFLICT (user_id) DO UPDATE SET
       plan_key = EXCLUDED.plan_key, stripe_customer_id = EXCLUDED.stripe_customer_id,
       stripe_subscription_id = EXCLUDED.stripe_subscription_id, stripe_price_id = EXCLUDED.stripe_price_id,
       status = EXCLUDED.status, current_period_start = EXCLUDED.current_period_start,
       current_period_end = EXCLUDED.current_period_end, cancel_at_period_end = EXCLUDED.cancel_at_period_end,
       canceled_at = EXCLUDED.canceled_at, updated_at = now()`,
    [userId, await planKeyForPrice(priceId, subscription.id, customerId, userId), customerId, subscription.id, priceId, subscription.status,
      timestamp(item?.current_period_start), timestamp(item?.current_period_end),
      subscription.cancel_at_period_end, timestamp(subscription.canceled_at)],
  );
}

async function processStripeEvent(event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      if (session.mode !== 'subscription' || !session.subscription) return;
      const client = stripe();
      if (!client) throw new Error('Stripe is not configured');
      const id = typeof session.subscription === 'string' ? session.subscription : session.subscription.id;
      await syncSubscription(await client.subscriptions.retrieve(id));
      const userId = session.metadata?.gptdoc_user_id
        || (typeof session.client_reference_id === 'string' ? session.client_reference_id : undefined);
      if (userId) {
        // Credentials are collected at signup; notify admins once payment is active.
        await notifyAdminsOfVerificationSubmission(userId).catch(() => undefined);
      }
      return;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      await syncSubscription(event.data.object);
      return;
    case 'invoice.payment_failed': {
      const invoice = event.data.object;
      const customerId = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
      if (customerId) {
        await adminPool.query(
          `UPDATE public.gptdoc_subscriptions SET status = 'past_due', updated_at = now()
            WHERE stripe_customer_id = $1`, [customerId],
        );
      }
      return;
    }
    default:
      return;
  }
}

/** Register before express.json(); Stripe signatures require the original bytes. */
export function billingWebhookRoutes(app: Express): void {
  app.post('/billing/webhook', express.raw({ type: 'application/json', limit: '1mb' }), async (req: Request, res: Response) => {
    const client = stripe();
    if (!client || !config.STRIPE_WEBHOOK_SECRET) {
      res.status(503).json({ error: 'Billing webhook is not configured' });
      return;
    }
    const signature = req.headers['stripe-signature'];
    if (typeof signature !== 'string' || !Buffer.isBuffer(req.body)) {
      res.status(400).json({ error: 'Invalid Stripe webhook request' });
      return;
    }
    let event: Stripe.Event;
    try {
      event = client.webhooks.constructEvent(req.body, signature, config.STRIPE_WEBHOOK_SECRET);
    } catch {
      res.status(400).json({ error: 'Invalid Stripe webhook signature' });
      return;
    }

    const claimed = await adminPool.query<{ event_id: string }>(
      `INSERT INTO public.stripe_webhook_events (event_id, event_type, status)
       VALUES ($1, $2, 'processing')
       ON CONFLICT (event_id) DO UPDATE SET status = 'processing', last_error = NULL
         WHERE public.stripe_webhook_events.status = 'failed'
       RETURNING event_id`, [event.id, event.type],
    );
    if (!claimed.rows[0]) {
      res.json({ received: true, duplicate: true });
      return;
    }
    try {
      await processStripeEvent(event);
      await adminPool.query(
        `UPDATE public.stripe_webhook_events SET status = 'processed', processed_at = now(), last_error = NULL
          WHERE event_id = $1`, [event.id],
      );
      res.json({ received: true });
    } catch {
      req.log.error({ stripeEventId: event.id, stripeEventType: event.type }, 'Stripe webhook processing failed');
      await adminPool.query(
        `UPDATE public.stripe_webhook_events SET status = 'failed', last_error = 'Processing failed'
          WHERE event_id = $1`, [event.id],
      );
      res.status(500).json({ error: 'Stripe webhook processing failed' });
    }
  });
}

export function billingRoutes(app: Express, getStripe = stripe): void {
  const router = Router();
  router.use(authenticate);

  router.get('/status', async (req, res) => {
    const [plansResult, subscriptionResult, usageResult] = await Promise.all([
      adminPool.query(
        `SELECT key, name, amount_cents, currency, billing_interval,
                monthly_note_limit, monthly_audio_minutes, features
           FROM public.gptdoc_plans WHERE is_active = true AND key = ANY($1::text[])
          ORDER BY amount_cents, billing_interval NULLS FIRST`, [plansForAccount(req.actor.platformRole)],
      ),
      adminPool.query(
        `SELECT plan_key, status, current_period_start, current_period_end,
                cancel_at_period_end, stripe_customer_id, stripe_subscription_id
           FROM public.gptdoc_subscriptions WHERE user_id = $1`, [req.actor.userId],
      ),
      adminPool.query<{ notes_used: number; audio_seconds_used: number }>(
        `SELECT
           COALESCE(sum(units) FILTER (WHERE usage_type='ai_note'),0)::int AS notes_used,
           COALESCE(sum(units) FILTER (WHERE usage_type='transcription_second'),0)::int AS audio_seconds_used
         FROM public.gptdoc_usage_events
        WHERE user_id=$1 AND status='consumed'
          AND created_at >= date_trunc('month',now())`,
        [req.actor.userId],
      ),
    ]);
    const subscriptionRow = subscriptionResult.rows[0];
    const subscription = subscriptionRow ? {
      plan_key: subscriptionRow.plan_key,
      status: subscriptionRow.status,
      current_period_start: subscriptionRow.current_period_start,
      current_period_end: subscriptionRow.current_period_end,
      cancel_at_period_end: subscriptionRow.cancel_at_period_end,
      stripe_customer_id: subscriptionRow.stripe_customer_id,
    } : {
      plan_key: null, status: 'inactive', current_period_start: null,
      current_period_end: null, cancel_at_period_end: false, stripe_customer_id: null,
    };
    res.json({
      plans: plansResult.rows.map((plan) => ({
        key: plan.key, name: plan.name, amount: plan.amount_cents / 100,
        currency: String(plan.currency).toUpperCase(), interval: plan.billing_interval,
        monthlyNoteLimit: plan.monthly_note_limit, monthlyAudioMinutes: plan.monthly_audio_minutes,
        features: plan.features,
      })),
      subscription,
      usage: {
        notesUsed: usageResult.rows[0]?.notes_used ?? 0,
        audioSecondsUsed: usageResult.rows[0]?.audio_seconds_used ?? 0,
      },
      checkoutAvailable: stripeCheckoutConfigured(req.actor.platformRole),
      portalAvailable: Boolean(
        getStripe()
        && subscriptionRow?.stripe_customer_id
        && subscriptionRow?.stripe_subscription_id
        && isManageableSubscriptionStatus(subscriptionRow?.status),
      ),
    });
  });

  router.post('/checkout', limiter(10, 60_000), async (req, res) => {
    const allowedPlans = plansForAccount(req.actor.platformRole);
    const plan = req.body?.plan === undefined ? allowedPlans[0] : req.body.plan;
    if (!isPaidPlanKey(plan)) {
      res.status(400).json({ error: 'Choose a valid monthly or annual GPTDoc plan.' });
      return;
    }
    if (!allowedPlans.includes(plan)) {
      res.status(403).json({ error: 'Choose a plan for your account type.', code: 'plan_account_mismatch' });
      return;
    }
    const client = getStripe();
    const priceId = stripePrices()[plan];
    if (!client || !priceId || !stripeCheckoutConfigured(req.actor.platformRole)) {
      const label = req.actor.platformRole === 'admin_staff' ? 'Admin staff' : 'Doctor';
      res.status(503).json({ error: label + ' subscription checkout is not configured yet.' });
      return;
    }
    const existing = await adminPool.query<{ stripe_customer_id: string | null; stripe_subscription_id: string | null; status: string }>(
      `SELECT stripe_customer_id, stripe_subscription_id, status
         FROM public.gptdoc_subscriptions WHERE user_id = $1`, [req.actor.userId],
    );
    const current = existing.rows[0];
    let customerId = current?.stripe_customer_id ?? null;
    if (customerId) {
      try {
        const customer = await client.customers.retrieve(customerId);
        if (customer.deleted) customerId = null;
      } catch (error) {
        if (!isMissingStripeResource(error)) throw error;
        // This commonly happens when a test-mode customer ID remains after a
        // deployment switches to live Stripe keys. The live account is the
        // authority: discard the stale linkage and create a live customer.
        customerId = null;
        req.log.warn({ userId: req.actor.userId }, 'Replacing stale Stripe customer linkage');
      }
    }
    if (customerId && current?.stripe_subscription_id && isManageableSubscriptionStatus(current.status)) {
      res.status(409).json({ error: 'Manage your existing plan through Billing settings' });
      return;
    }
    if (!customerId) {
      const customer = await client.customers.create({ email: req.actor.email, metadata: { gptdoc_user_id: req.actor.userId } });
      customerId = customer.id;
      await adminPool.query(
        `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status, stripe_customer_id)
         VALUES ($1, $2, 'incomplete', $3)
         ON CONFLICT (user_id) DO UPDATE SET
           plan_key = EXCLUDED.plan_key,
           status = 'incomplete',
           stripe_customer_id = EXCLUDED.stripe_customer_id,
           stripe_subscription_id = NULL,
           stripe_price_id = NULL,
           current_period_start = NULL,
           current_period_end = NULL,
           cancel_at_period_end = false,
           canceled_at = NULL,
           updated_at = now()`,
        [req.actor.userId, plan, customerId],
      );
    } else {
      await adminPool.query(
        `UPDATE public.gptdoc_subscriptions
            SET plan_key = $2, status = 'incomplete', stripe_subscription_id = NULL,
                stripe_price_id = NULL, current_period_start = NULL,
                current_period_end = NULL, cancel_at_period_end = false,
                canceled_at = NULL, updated_at = now()
          WHERE user_id = $1`,
        [req.actor.userId, plan],
      );
    }
    const checkout = await client.checkout.sessions.create({
      mode: 'subscription', customer: customerId, client_reference_id: req.actor.userId,
      line_items: [{ price: priceId, quantity: 1 }], allow_promotion_codes: true,
      success_url: `${config.APP_URL}/app?view=subscription&billing=success`,
      cancel_url: `${config.APP_URL}/app?view=subscription&billing=cancelled`,
      metadata: { gptdoc_user_id: req.actor.userId, gptdoc_plan: plan },
      subscription_data: { metadata: { gptdoc_user_id: req.actor.userId, gptdoc_plan: plan } },
    });
    if (!checkout.url) {
      res.status(502).json({ error: 'Stripe did not return a Checkout URL' });
      return;
    }
    res.json({ url: checkout.url });
  });

  router.post('/portal', limiter(10, 60_000), async (req, res) => {
    const client = getStripe();
    if (!client) {
      res.status(503).json({ error: 'Billing management is not configured yet' });
      return;
    }
    const result = await adminPool.query<{ stripe_customer_id: string | null }>(
      `SELECT stripe_customer_id FROM public.gptdoc_subscriptions WHERE user_id = $1`, [req.actor.userId],
    );
    const customerId = result.rows[0]?.stripe_customer_id;
    if (!customerId) {
      res.status(409).json({ error: 'No paid billing account exists yet' });
      return;
    }
    const portal = await client.billingPortal.sessions.create({ customer: customerId, return_url: `${config.APP_URL}/app?view=subscription` });
    res.json({ url: portal.url });
  });
  app.use('/billing', router);
}
