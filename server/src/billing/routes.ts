import express, { Router, type Express, type Request, type Response } from 'express';
import Stripe from 'stripe';
import type { PlatformRole } from '../authz/accountCapabilities.js';
import { config } from '../config.js';
import { adminPool, withoutActor } from '../db.js';
import { send } from '../email/mailer.js';
import { availableTrialDays, startCheckout } from './checkout.js';
import { processStripeEvent } from './webhook.js';
import { authenticate, limiter } from '../middleware.js';
import { checkoutIsConfigured, isManageableSubscriptionStatus, isPaidPlanKey, plansForAccount, type StripePrices } from './plans.js';
import { notifyAdminsOfVerificationSubmission } from '../platform/notifyAdmins.js';

let stripeInstance: Stripe | null = null;

function stripe(): Stripe | null {
  if (!config.STRIPE_SECRET_KEY) return null;
  stripeInstance ??= new Stripe(config.STRIPE_SECRET_KEY, { timeout: 10_000 });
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

/** Register before express.json(); Stripe signatures require the original bytes. */
export function billingWebhookRoutes(app: Express, getStripe = stripe, sendMail = send): void {
  app.post('/billing/webhook', express.raw({ type: 'application/json', limit: '1mb' }), async (req: Request, res: Response) => {
    const client = getStripe();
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

    try {
      const result = await withoutActor(async tx => {
        // Claim, projection and completion commit together. Concurrent deliveries
        // wait on the event row and a crashed delivery can be retried.
        const claimed = await tx.query(
          `INSERT INTO public.stripe_webhook_events (event_id, event_type, status) VALUES ($1,$2,'processing')
           ON CONFLICT (event_id) DO UPDATE SET status='processing', last_error=NULL
           WHERE stripe_webhook_events.status <> 'processed' RETURNING event_id`, [event.id, event.type]);
        if (!claimed.rows.length) return { duplicate: true };
        const notifyUser = await processStripeEvent(tx, client, stripePrices(), event, sendMail);
        await tx.query(`UPDATE public.stripe_webhook_events SET status='processed', processed_at=now(), last_error=NULL WHERE event_id=$1`, [event.id]);
        return { notifyUser };
      });
      if (result.notifyUser) await notifyAdminsOfVerificationSubmission(result.notifyUser).catch(() => undefined);
      res.json({ received: true, ...(result.duplicate && { duplicate: true }) });
    } catch {
      req.log.error({ stripeEventId: event.id, stripeEventType: event.type }, 'Stripe webhook processing failed');
      await adminPool.query(
        `INSERT INTO public.stripe_webhook_events (event_id,event_type,status,last_error)
         VALUES ($1,$2,'failed','Processing failed') ON CONFLICT (event_id) DO UPDATE SET status='failed', last_error='Processing failed'
         WHERE stripe_webhook_events.status <> 'processed'`, [event.id, event.type]);
      res.status(500).json({ error: 'Stripe webhook processing failed' });
    }
  });
}

export function billingRoutes(app: Express, getStripe = stripe): void {
  const router = Router();
  router.get('/offer', (_req, res) => { res.json({ trialDays: config.BILLING_TRIAL_DAYS }); });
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
                cancel_at_period_end, stripe_customer_id, stripe_subscription_id, trial_end, trial_used_at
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
    const subscription = isPaidPlanKey(subscriptionRow?.plan_key) ? {
      plan_key: subscriptionRow.plan_key,
      status: subscriptionRow.status,
      current_period_start: subscriptionRow.current_period_start,
      trial_end: subscriptionRow.trial_end,
      current_period_end: subscriptionRow.current_period_end,
      cancel_at_period_end: subscriptionRow.cancel_at_period_end,
      stripe_customer_id: subscriptionRow.stripe_customer_id,
    } : {
      plan_key: null, status: 'inactive', current_period_start: null,
      trial_end: null, current_period_end: null, cancel_at_period_end: false, stripe_customer_id: null,
    };
    res.json({
      plans: plansResult.rows.map((plan) => ({
        key: plan.key, name: plan.name, amount: plan.amount_cents / 100,
        currency: String(plan.currency).toUpperCase(), interval: plan.billing_interval,
        monthlyNoteLimit: plan.monthly_note_limit, monthlyAudioMinutes: plan.monthly_audio_minutes,
        features: plan.features,
      })),
      subscription,
      trialDays: await availableTrialDays(subscriptionRow, getStripe()),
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
    const checkout = await startCheckout(client, req.actor, plan, priceId);
    if ('managed' in checkout) {
      res.status(409).json({ error: 'Manage your existing plan through Billing settings' });
      return;
    }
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
      res.status(409).json({ error: 'No billing account exists yet' });
      return;
    }
    const portal = await client.billingPortal.sessions.create({ customer: customerId, return_url: `${config.APP_URL}/app?view=subscription` });
    res.json({ url: portal.url });
  });
  // Provider errors can contain submitted customer data. Keep them out of the application error logger.
  router.use((error: unknown, req: Request, res: Response, next: express.NextFunction) => {
    if (!(error instanceof Stripe.errors.StripeError)) return next(error);
    req.log?.warn({ type: error.type }, 'Stripe billing request failed');
    res.status(502).json({ error: 'Billing is temporarily unavailable. Please try again.' });
  });
  app.use('/billing', router);
}
