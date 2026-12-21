import { codingJurisdictionOf, type CodingJurisdiction } from '../ai/codingJurisdiction.js';
import { checkoutPayload, portalPayload } from './us-payload.js';
import express, { type Express, type Request } from 'express';
import type Stripe from 'stripe';
import { recordEarning } from './partners.js';
import { z } from 'zod';
import { accountRegion, signInCountryHint } from '../account/workspace-region.js';
import { billingCurrency, type QuoteCurrency } from './checkout-prices.js';
import { adminPool, type Actor, withActor } from '../db.js';
import { config } from '../config.js';
import { authenticate, limiter } from '../middleware.js';
import { accountAccess, CLINIC_SEAT_JOIN, COUNTED_USAGE } from './access.js';
import { isManageableSubscriptionStatus } from './plans.js';
import type { CheckoutPlan, CheckoutPrices, CheckoutQuote } from './checkout-prices.js';
import {
  appReturnUrl,
  checkoutAvailable,
  checkoutPrices,
  clinicCheckoutAvailable,
  clinicPriceId,
  monthlyPriceId,
  staffCheckoutAvailable,
  staffPriceId,
  stripe,
  yearlyPriceId,
} from './stripe.js';
import { syncSubscription, type SyncOutcome } from './subscription-sync.js';
import { staffMemberships } from '../frontdesk/access.js';
import { digest } from '../clinical/connected/shared.js';

/**
 * GPTDoc's own subscription: what the account has, checkout, the customer
 * portal, and the webhook Stripe reports payment through.
 *
 * Stripe is the record of what was paid. gptdoc_subscriptions is a copy this
 * server keeps so that deciding access never waits on Stripe, and the copy is
 * only ever written from a subscription fetched from Stripe with the secret
 * key: never from the browser, and never from the body of an event.
 */

const NOT_CONFIGURED = { error: 'Subscription billing is not set up on this server yet.', code: 'billing_not_configured' };

interface SubscriptionRow {
  plan_key: string;
  status: string;
  current_period_start: Date | null;
  current_period_end: Date | null;
  cancel_at_period_end: boolean;
  stripe_customer_id: string | null;
}

async function subscriptionRow(userId: string): Promise<SubscriptionRow | null> {
  const { rows } = await adminPool.query<SubscriptionRow>(
    `SELECT plan_key, status, current_period_start, current_period_end, cancel_at_period_end, stripe_customer_id
       FROM public.gptdoc_subscriptions WHERE user_id = $1`,
    [userId],
  );
  return rows[0] ?? null;
}

const isPaidPlan = (key: string | undefined): key is 'pro_monthly' | 'pro_yearly' =>
  key === 'pro_monthly' || key === 'pro_yearly';

/** Stripe's own word for why a call failed; never its message, which can quote what was sent. */
function stripeFailure(error: unknown): string {
  const e = error as { type?: unknown; code?: unknown };
  return [e.type, e.code].filter((part): part is string => typeof part === 'string').join(':') || 'error';
}

const isMissing = (error: unknown): boolean => (error as { code?: unknown }).code === 'resource_missing';

/** How long the same purchase, asked for again, is the same checkout page. */
const SAME_CHECKOUT_MS = 30 * 60_000;

/**
 * Opens a checkout page. The same purchase asked for again soon after (a second
 * tab, a double press, going back and pressing again) is answered with the
 * page already open, by giving Stripe the same idempotency key.
 *
 * Whether there is a plan already is read before this, so two pages opened
 * before either is paid could both be: two subscriptions, charged every month.
 * One page can be paid once.
 */
async function openCheckout(client: Stripe, params: Stripe.Checkout.SessionCreateParams, now = Date.now()): Promise<Stripe.Checkout.Session> {
  try {
    return await client.checkout.sessions.create(params, { idempotencyKey: `checkout-${digest([params, Math.floor(now / SAME_CHECKOUT_MS)])}` });
  } catch (error) {
    // Stripe keeps a failure of its own under the key as well, and would answer
    // with it until the half hour is up. No page was opened: ask for a new one.
    const status = (error as { statusCode?: unknown }).statusCode;
    if (typeof status !== 'number' || status < 500) throw error;
    return client.checkout.sessions.create(params);
  }
}

async function accountBillingCountry(actor: Actor) {
  const state = await withActor(actor, tx => accountRegion(tx, actor));
  return codingJurisdictionOf(state.practiceCountry ?? state.profileCountry);
}

interface ManagedClinicRow {
  country: CodingJurisdiction;
  id: string;
  name: string;
  role: 'owner' | 'admin';
  seats_used: number;
  status: string | null;
  seats: number | null;
  current_period_end: Date | null;
  cancel_at_period_end: boolean | null;
  /** The practice's Stripe customer, from whichever of its two subscriptions has one. */
  stripe_customer_id: string | null;
  staff_seats_used: number;
  staff_status: string | null;
  staff_seats: number | null;
  staff_period_end: Date | null;
  staff_cancel_at_period_end: boolean | null;
}

/**
 * The practices this account runs (owner or admin), each with its clinic plan
 * and the seats it would need, and its office staff seats and the staff it has.
 */
async function managedClinics(userId: string, practiceId?: string): Promise<ManagedClinicRow[]> {
  const { rows } = await adminPool.query<ManagedClinicRow>(
    `SELECT p.id, p.name, p.country, m.role,
            (SELECT count(*)::int FROM public.practice_members o
              WHERE o.practice_id = p.id AND o.is_active AND o.role <> 'staff') AS seats_used,
            ps.status, ps.seats, ps.current_period_end, ps.cancel_at_period_end,
            COALESCE(ps.stripe_customer_id, ss.stripe_customer_id) AS stripe_customer_id,
            (SELECT count(*)::int FROM public.practice_members o
              WHERE o.practice_id = p.id AND o.is_active AND o.role = 'staff') AS staff_seats_used,
            ss.status AS staff_status, ss.seats AS staff_seats, ss.current_period_end AS staff_period_end,
            ss.cancel_at_period_end AS staff_cancel_at_period_end
       FROM public.practice_members m
       JOIN public.practices p ON p.id = m.practice_id
       LEFT JOIN public.practice_subscriptions ps ON ps.practice_id = p.id
       LEFT JOIN public.practice_staff_subscriptions ss ON ss.practice_id = p.id
      WHERE m.user_id = $1 AND m.is_active AND m.role IN ('owner', 'admin')
        AND ($2::uuid IS NULL OR p.id = $2::uuid)
      ORDER BY p.name, p.id
      LIMIT 20`,
    [userId, practiceId ?? null],
  );
  return rows;
}

type PlanRow = { key: CheckoutPlan; features: unknown };

const planOut = (row: PlanRow | undefined, quote: CheckoutQuote | undefined) => row && quote
  ? {
      ...quote,
      features: Array.isArray(row.features) ? row.features.filter((f): f is string => typeof f === 'string') : [],
    }
  : null;

/** The clinic whose plan covers this account, if one does. */
async function coveringClinic(userId: string): Promise<string | null> {
  const { rows } = await adminPool.query<{ name: string }>(
    `SELECT p.name FROM public.users u ${CLINIC_SEAT_JOIN}
       JOIN public.practices p ON p.id = c.clinic_practice_id
      WHERE u.id = $1`,
    [userId],
  );
  return rows[0]?.name ?? null;
}

async function quoteAvailable(plan: CheckoutPlan, currency: QuoteCurrency) {
  // Explicitly configured legacy annual checkout remains available to existing callers.
  return (await checkoutPrices([plan], currency))[plan];
}
const unavailableInMarket = {
  error: 'This plan has no confirmed price in the practice billing currency.',
  code: 'price_unavailable',
};

async function clinicStatus(userId: string, coveredByClinic: boolean, plans: PlanRow[], prices: CheckoutPrices) {
  const [managed, coveredBy, membership] = await Promise.all([
    managedClinics(userId),
    coveredByClinic ? coveringClinic(userId) : Promise.resolve(null),
    adminPool.query('SELECT 1 FROM public.practice_members WHERE user_id = $1 AND is_active LIMIT 1', [userId]),
  ]);
  const clinicRow = plans.find(p => p.key === 'clinic_monthly');
  const staffRow = plans.find(p => p.key === 'clinic_staff_monthly');
  const plan = planOut(clinicRow, prices.clinic_monthly);
  const staffPlan = planOut(staffRow, prices.clinic_staff_monthly);
  const currencies = new Set(managed.map(p => billingCurrency(p.country)));
  const keys = plans.map(p => p.key);
  const localPrices = new Map(await Promise.all([...currencies].map(async currency =>
    [currency, await checkoutPrices(keys, currency)] as const
  )));
  const client = stripe();
  return {
    plan,
    checkoutAvailable: Boolean(plan),
    coveredBy,
    /** Whether the account is in a clinic at all, in any role. One that is not can make its own (POST /billing/clinic). */
    inClinic: membership.rows.length > 0,
    /** Office staff seats: per staff member. Null when they are not on sale here. */
    staffPlan,
    staffCheckoutAvailable: Boolean(staffPlan),
    practices: managed.map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      plan: planOut(clinicRow, localPrices.get(billingCurrency(p.country))?.clinic_monthly),
      staffPlan: planOut(staffRow, localPrices.get(billingCurrency(p.country))?.clinic_staff_monthly),
      seatsUsed: p.seats_used,
      subscription: p.status
        ? {
            status: p.status,
            seats: p.seats ?? 0,
            current_period_end: p.current_period_end,
            cancel_at_period_end: p.cancel_at_period_end ?? false,
          }
        : null,
      staff: {
        seatsUsed: p.staff_seats_used,
        subscription: p.staff_status
          ? {
              status: p.staff_status,
              seats: p.staff_seats ?? 0,
              current_period_end: p.staff_period_end,
              cancel_at_period_end: p.staff_cancel_at_period_end ?? false,
            }
          : null,
      },
      // Billing is the owner's: an admin sees the plan but does not pay for it.
      portalAvailable: Boolean(client && p.role === 'owner' && p.stripe_customer_id),
    })),
  };
}

export function subscriptionRoutes(app: Express): void {
  /**
   * What a new account is offered, for the public pages. No account needed and
   * nothing about one returned: the number of free notes is a setting of this
   * deployment, and a pricing page that printed its own number would be wrong
   * the day the setting changed.
   */
  app.get('/billing/offer', limiter(60, 60_000), async (req, res) => {
    let prices: CheckoutPrices = {};
    let regionalPrices: { US: CheckoutPrices; GB: CheckoutPrices } | undefined;
    try {
      const active = await adminPool.query<{ key: string }>(
        "SELECT key FROM public.gptdoc_plans WHERE is_active AND key IN ('pro_monthly', 'pro_yearly', 'clinic_monthly', 'clinic_staff_monthly')",
      );
      const keys = active.rows.map(p => p.key);
      const [cad, usd, gbp] = await Promise.all([checkoutPrices(keys), checkoutPrices(keys, 'usd'), checkoutPrices(keys, 'gbp')]);
      prices = cad;
      if (Object.keys(usd).length || Object.keys(gbp).length) regionalPrices = { US: usd, GB: gbp };
    } catch {
      req.log.warn('billing: public offer prices unavailable');
    }
    const country = signInCountryHint(req);
    res.set('Cache-Control', 'private, no-store').json({
      trialNoteLimit: config.TRIAL_NOTE_LIMIT,
      prices,
      regionalPrices,
      ...(config.GA4_HOMEPAGE_API_SECRET && { homepageAnalytics: true }),
      ...(country && { signInCountry: country }),
    });
  });

  app.get('/billing/status', authenticate, async (req, res) => {
    const userId = req.actor.userId;
    const [plans, row, usage, access] = await Promise.all([
      adminPool.query<{
        key: CheckoutPlan;
        name: string;
        monthly_note_limit: number | null;
        monthly_audio_minutes: number | null;
        features: unknown;
      }>(
        `SELECT key, name, monthly_note_limit, monthly_audio_minutes, features
           FROM public.gptdoc_plans
          WHERE is_active = true AND key IN ('pro_monthly', 'pro_yearly', 'clinic_monthly', 'clinic_staff_monthly')
          ORDER BY key`,
      ),
      subscriptionRow(userId),
      adminPool.query<{ usage_type: string; used: number }>(
        `SELECT e.usage_type, COALESCE(sum(e.units), 0)::int AS used
           FROM public.gptdoc_usage_events e
          WHERE e.user_id = $1
            AND e.usage_type IN ('ai_note', 'transcription_second')
            AND e.created_at >= date_trunc('month', now())
            AND ${COUNTED_USAGE}
          GROUP BY e.usage_type`,
        [userId],
      ),
      accountAccess(userId),
    ]);
    const used = (type: string) => usage.rows.find((u) => u.usage_type === type)?.used ?? 0;
    const established = row && isPaidPlan(row.plan_key) ? row : null;
    const prices = await checkoutPrices(plans.rows.map(p => p.key), billingCurrency(await accountBillingCountry(req.actor)));
    const [clinic, staffOf] = await Promise.all([clinicStatus(userId, access.reason === 'clinic', plans.rows, prices), staffMemberships(userId)]);

    res.json({
      plans: plans.rows.flatMap((plan) => isPaidPlan(plan.key) && prices[plan.key] ? [{
        key: plan.key,
        name: plan.name,
        ...prices[plan.key],
        monthlyNoteLimit: plan.monthly_note_limit,
        monthlyAudioMinutes: plan.monthly_audio_minutes,
        features: Array.isArray(plan.features) ? plan.features.filter((f): f is string => typeof f === 'string') : [],
      }] : []),
      subscription: {
        plan_key: established?.plan_key ?? null,
        status: established?.status ?? 'inactive',
        current_period_start: established?.current_period_start ?? null,
        current_period_end: established?.current_period_end ?? null,
        cancel_at_period_end: established?.cancel_at_period_end ?? false,
      },
      usage: { notesUsed: used('ai_note'), audioSecondsUsed: used('transcription_second') },
      // What the account may do now and why, so the screens can say it before
      // a request is refused: free notes left, a payment that is due, a plan
      // that has ended.
      access: { level: access.level, reason: access.reason, paymentDueBy: access.paymentDueBy },
      trial: access.trial,
      checkoutAvailable: Boolean(prices.pro_monthly),
      portalAvailable: Boolean(stripe() && row?.stripe_customer_id),
      clinic,
      // The practices this account works in as office staff, and whether its
      // seat in each is covered: what the front desk link and page go by.
      frontDesk: { staffOf: staffOf.map((m) => ({ practiceId: m.practiceId, practiceName: m.practiceName, state: m.state, covered: m.covered })) },
    });
  });

  /**
   * The clinic a plan and office staff seats are bought for, made by an account
   * that is in none.
   *
   * Setup makes it from the practice name, which is optional there, and setup
   * is saved once: a clinician who left the name blank had nothing to buy a
   * plan for, and no way to change that. Through the same database function as
   * setup and as the account itself, so the same row rules decide it.
   */
  app.post('/billing/clinic', authenticate, limiter(10, 60_000), async (req, res) => {
    const parsed = z.object({ name: z.string().trim().min(2).max(150) }).strict().safeParse(req.body ?? {});
    if (!parsed.success) return void res.status(400).json({ error: 'Enter the name of your clinic.', code: 'invalid_request' });
    const clinic = await withActor(req.actor, async (tx) => {
      // A second press, or a second tab, waits here and then finds the clinic the first one made.
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`own-clinic:${req.actor.userId}`]);
      const member = await tx.query('SELECT 1 FROM public.practice_members WHERE user_id = $1 AND is_active LIMIT 1', [req.actor.userId]);
      if (member.rows[0]) return null;
      const region = await accountRegion(tx, req.actor);
      const { rows } = await tx.query<{ id: string; name: string }>(
        'SELECT id, name FROM public.create_practice(p_name => $1, p_country => $2)',
        [parsed.data.name, codingJurisdictionOf(region.profileCountry)],
      );
      return rows[0] ?? null;
    });
    if (!clinic) return void res.status(409).json({ error: 'This account already belongs to a clinic.', code: 'already_in_clinic' });
    res.status(201).json({ id: clinic.id, name: clinic.name });
  });

  /**
   * Checkout for office staff seats: one subscription for the practice, a seat
   * per staff member, beside its clinic plan. Only the owner buys them. The
   * number starts at the staff the practice has now and can be changed on
   * Stripe's page.
   */
  app.post('/billing/clinic/staff/checkout', authenticate, limiter(10, 60_000), async (req, res) => {
    const client = stripe();
    const price = staffPriceId();
    if (!client || !price || !staffCheckoutAvailable()) return void res.status(503).json(NOT_CONFIGURED);

    const parsed = z.object({
      practiceId: z.string().uuid(),
      seats: z.coerce.number().int().min(1).max(500).optional(),
    }).safeParse(req.body ?? {});
    if (!parsed.success) return void res.status(400).json({ error: 'Choose a practice and between 1 and 500 seats.' });

    const userId = req.actor.userId;
    const practice = (await managedClinics(userId, parsed.data.practiceId))[0];
    if (!practice || practice.role !== 'owner') {
      return void res.status(403).json({ error: 'Only the practice owner can buy office staff seats.', code: 'not_practice_owner' });
    }
    if (practice.staff_status && isManageableSubscriptionStatus(practice.staff_status)) {
      return void res.status(409).json({
        error: 'This practice already has office staff seats. Use Manage clinic billing to change how many.',
        code: 'staff_seats_already_subscribed',
      });
    }
    if (!await quoteAvailable('clinic_staff_monthly',billingCurrency(practice.country))) return void res.status(409).json(unavailableInMarket);
    const seats = parsed.data.seats ?? Math.max(1, practice.staff_seats_used);
    const metadata = { practice_id: practice.id, purchased_by: userId };
    const country = practice.country;
    const base: Stripe.Checkout.SessionCreateParams = {
      mode: 'subscription',
      currency: billingCurrency(practice.country),
      line_items: [{ price, quantity: seats, adjustable_quantity: { enabled: true, minimum: 1, maximum: 500 } }],
      client_reference_id: userId,
      metadata,
      subscription_data: { metadata },
      success_url: `${appReturnUrl('success')}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: appReturnUrl('cancelled'),
    };
    try {
      let session: Stripe.Checkout.Session;
      try {
        // The practice's one Stripe customer, shared with its clinic plan when it has one.
        session = await openCheckout(client, checkoutPayload(country,
          practice.stripe_customer_id ? { ...base, customer: practice.stripe_customer_id } : { ...base, customer_email: req.actor.email }, appReturnUrl,
        ));
      } catch (error) {
        if (!practice.stripe_customer_id || !isMissing(error)) throw error;
        session = await openCheckout(client, checkoutPayload(country, { ...base, customer_email: req.actor.email }, appReturnUrl));
      }
      if (!session.url) throw new Error('no_url');
      res.json({ url: session.url });
    } catch (error) {
      req.log.error({ stripe: stripeFailure(error) }, 'billing: staff seat checkout could not be opened');
      res.status(502).json({ error: 'Checkout could not be opened. Nothing was charged. Try again in a moment.' });
    }
  });

  /**
   * Checkout for a clinic plan: one subscription for the practice, a seat per
   * clinician. Only the practice's owner buys it. The number of seats starts
   * at the clinicians the practice has now and can be changed on Stripe's page.
   */
  app.post('/billing/clinic/checkout', authenticate, limiter(10, 60_000), async (req, res) => {
    const client = stripe();
    const price = clinicPriceId();
    if (!client || !price || !clinicCheckoutAvailable()) return void res.status(503).json(NOT_CONFIGURED);

    const parsed = z.object({
      practiceId: z.string().uuid(),
      seats: z.coerce.number().int().min(1).max(500).optional(),
    }).safeParse(req.body ?? {});
    if (!parsed.success) return void res.status(400).json({ error: 'Choose a practice and between 1 and 500 seats.' });

    const userId = req.actor.userId;
    const practice = (await managedClinics(userId, parsed.data.practiceId))[0];
    if (!practice || practice.role !== 'owner') {
      return void res.status(403).json({ error: 'Only the practice owner can buy its clinic plan.', code: 'not_practice_owner' });
    }
    if (practice.status && isManageableSubscriptionStatus(practice.status)) {
      return void res.status(409).json({
        error: 'This practice already has a clinic plan. Use Manage clinic billing to change its seats.',
        code: 'clinic_already_subscribed',
      });
    }
    if (!await quoteAvailable('clinic_monthly',billingCurrency(practice.country))) return void res.status(409).json(unavailableInMarket);
    const seats = parsed.data.seats ?? Math.max(1, practice.seats_used);
    const metadata = { practice_id: practice.id, purchased_by: userId };
    const country = practice.country;
    const base: Stripe.Checkout.SessionCreateParams = {
      mode: 'subscription',
      currency: billingCurrency(practice.country),
      line_items: [{ price, quantity: seats, adjustable_quantity: { enabled: true, minimum: 1, maximum: 500 } }],
      client_reference_id: userId,
      metadata,
      subscription_data: { metadata },
      success_url: `${appReturnUrl('success')}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: appReturnUrl('cancelled'),
    };
    try {
      let session: Stripe.Checkout.Session;
      try {
        session = await openCheckout(client, checkoutPayload(country,
          practice.stripe_customer_id ? { ...base, customer: practice.stripe_customer_id } : { ...base, customer_email: req.actor.email }, appReturnUrl,
        ));
      } catch (error) {
        if (!practice.stripe_customer_id || !isMissing(error)) throw error;
        session = await openCheckout(client, checkoutPayload(country, { ...base, customer_email: req.actor.email }, appReturnUrl));
      }
      if (!session.url) throw new Error('no_url');
      res.json({ url: session.url });
    } catch (error) {
      req.log.error({ stripe: stripeFailure(error) }, 'billing: clinic checkout could not be opened');
      res.status(502).json({ error: 'Checkout could not be opened. Nothing was charged. Try again in a moment.' });
    }
  });

  /** Stripe's portal for the practice's clinic plan and office staff seats: seats, payment method, cancellation. Owner only. */
  app.post('/billing/clinic/portal', authenticate, limiter(10, 60_000), async (req, res) => {
    const client = stripe();
    if (!client) return void res.status(503).json(NOT_CONFIGURED);
    const parsed = z.object({ practiceId: z.string().uuid() }).safeParse(req.body ?? {});
    if (!parsed.success) return void res.status(400).json({ error: 'Choose a practice.' });
    const practice = (await managedClinics(req.actor.userId, parsed.data.practiceId))[0];
    if (!practice || practice.role !== 'owner') {
      return void res.status(403).json({ error: 'Only the practice owner can manage its clinic plan.', code: 'not_practice_owner' });
    }
    if (!practice.stripe_customer_id) {
      return void res.status(409).json({ error: 'This practice has no clinic plan or office staff seats yet.', code: 'no_billing_account' });
    }
    try {
      const session = await client.billingPortal.sessions.create(portalPayload(practice.country, {
        customer: practice.stripe_customer_id,
        return_url: appReturnUrl('portal'),
      }, appReturnUrl('portal')));
      res.json({ url: session.url });
    } catch (error) {
      req.log.error({ stripe: stripeFailure(error) }, 'billing: clinic portal could not be opened');
      res.status(502).json({ error: 'Billing settings could not be opened. Try again in a moment.' });
    }
  });

  app.post('/billing/checkout', authenticate, limiter(10, 60_000), async (req, res) => {
    const client = stripe();
    if (!client || !checkoutAvailable()) return void res.status(503).json(NOT_CONFIGURED);

    const parsed = z.object({ plan: z.enum(['pro_monthly', 'pro_yearly']).default('pro_monthly') }).safeParse(req.body ?? {});
    if (!parsed.success) return void res.status(400).json({ error: 'Choose the monthly or the yearly plan.' });
    // Annual is optional and no longer sold by default. Never fall back to the
    // monthly price: that would charge a different amount than asked for.
    if (parsed.data.plan === 'pro_yearly' && !yearlyPriceId()) {
      return void res.status(400).json({ error: 'The annual plan is not offered on this deployment.' });
    }
    const price = parsed.data.plan === 'pro_yearly' ? yearlyPriceId() : monthlyPriceId();

    const userId = req.actor.userId;
    const row = await subscriptionRow(userId);
    if (row && isPaidPlan(row.plan_key) && isManageableSubscriptionStatus(row.status)) {
      // A second subscription would be a second charge every month. One that
      // is behind on payment is fixed in the portal, not by buying another.
      return void res.status(409).json(
        row.status === 'active'
          ? { error: 'This account already has a subscription. Use Manage billing to change it.', code: 'already_subscribed' }
          : { error: 'This subscription needs a payment before it can continue. Use Manage billing to update it.', code: 'subscription_needs_payment' },
      );
    }

    const country = await accountBillingCountry(req.actor);
    const currency = billingCurrency(country);
    if (!await quoteAvailable(parsed.data.plan,currency)) return void res.status(409).json(unavailableInMarket);
    const base: Stripe.Checkout.SessionCreateParams = {
      mode: 'subscription',
      currency,
      line_items: [{ price: price!, quantity: 1 }],
      // The account this payment is for, written where only this server's key
      // can write it. The webhook reads it back from the subscription.
      client_reference_id: userId,
      metadata: { user_id: userId },
      subscription_data: { metadata: { user_id: userId } },
      success_url: `${appReturnUrl('success')}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: appReturnUrl('cancelled'),
    };
    try {
      let session: Stripe.Checkout.Session;
      try {
        session = await openCheckout(client, checkoutPayload(country,
          row?.stripe_customer_id ? { ...base, customer: row.stripe_customer_id } : { ...base, customer_email: req.actor.email }, appReturnUrl,
        ));
      } catch (error) {
        // The customer on file was deleted in Stripe. Start again without it.
        if (!row?.stripe_customer_id || !isMissing(error)) throw error;
        session = await openCheckout(client, checkoutPayload(country, { ...base, customer_email: req.actor.email }, appReturnUrl));
      }
      if (!session.url) throw new Error('no_url');
      res.json({ url: session.url });
    } catch (error) {
      req.log.error({ stripe: stripeFailure(error) }, 'billing: checkout could not be opened');
      res.status(502).json({ error: 'Checkout could not be opened. Nothing was charged. Try again in a moment.' });
    }
  });

  /**
   * The return from checkout. The webhook is what keeps a subscription
   * current, but it can lag the redirect by seconds, or be misconfigured on a
   * new deployment, and a doctor who has just paid would be looking at "no
   * plan". The session is fetched from Stripe and must name this account.
   */
  app.post('/billing/checkout/confirm', authenticate, limiter(20, 60_000), async (req, res) => {
    const client = stripe();
    if (!client) return void res.status(503).json(NOT_CONFIGURED);
    const parsed = z.object({ sessionId: z.string().regex(/^cs_[A-Za-z0-9_]{8,250}$/) }).safeParse(req.body ?? {});
    if (!parsed.success) return void res.status(400).json({ error: 'That checkout reference is not valid.' });

    let outcome: SyncOutcome | 'not_paid' = 'not_paid';
    try {
      const session = await client.checkout.sessions.retrieve(parsed.data.sessionId);
      if (session.client_reference_id !== req.actor.userId) {
        return void res.status(404).json({ error: 'That checkout was not found for this account.' });
      }
      if (session.mode === 'subscription' && session.status === 'complete' && session.subscription) {
        const id = typeof session.subscription === 'string' ? session.subscription : session.subscription.id;
        outcome = await syncSubscription(await client.subscriptions.retrieve(id), req.actor.userId);
      }
    } catch (error) {
      if (isMissing(error)) return void res.status(404).json({ error: 'That checkout was not found for this account.' });
      req.log.error({ stripe: stripeFailure(error) }, 'billing: checkout could not be confirmed');
      return void res.status(502).json({ error: 'The payment could not be confirmed yet. It will appear here as soon as Stripe reports it.' });
    }
    if (outcome !== 'synced' && outcome !== 'not_paid') {
      req.log.warn({ outcome }, 'billing: a confirmed checkout was not applied to the account');
    }
    // Covered, by two subscriptions that will both be charged. Said here, to
    // the person who just paid: nobody else is looking.
    if (outcome === 'duplicate_subscription') return void res.json({ confirmed: true, duplicate: true });
    res.json({ confirmed: outcome === 'synced' });
  });

  app.post('/billing/portal', authenticate, limiter(10, 60_000), async (req, res) => {
    const client = stripe();
    if (!client) return void res.status(503).json(NOT_CONFIGURED);
    const row = await subscriptionRow(req.actor.userId);
    if (!row?.stripe_customer_id) {
      return void res.status(409).json({ error: 'There is no billing account to manage yet. Subscribe first.', code: 'no_billing_account' });
    }
    try {
      const session = await client.billingPortal.sessions.create(portalPayload(await accountBillingCountry(req.actor), {
        customer: row.stripe_customer_id,
        return_url: appReturnUrl('portal'),
      }, appReturnUrl('portal')));
      res.json({ url: session.url });
    } catch (error) {
      req.log.error({ stripe: stripeFailure(error) }, 'billing: portal could not be opened');
      res.status(502).json({ error: 'Billing settings could not be opened. Try again in a moment.' });
    }
  });
}

/** The subscription an invoice is for; newer API versions moved it under `parent`. */
function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const legacy = (invoice as unknown as { subscription?: string | { id: string } | null }).subscription;
  const parent = (invoice as unknown as {
    parent?: { subscription_details?: { subscription?: string | { id: string } | null } | null } | null;
  }).parent?.subscription_details?.subscription;
  const found = legacy ?? parent ?? null;
  return typeof found === 'string' ? found : found?.id ?? null;
}

type Handled = SyncOutcome | 'ignored';

async function handleEvent(client: Stripe, event: Stripe.Event): Promise<Handled> {
  let subscriptionId: string | null = null;
  let hintedUserId: string | null = null;
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      if (session.mode !== 'subscription' || !session.subscription) return 'ignored';
      subscriptionId = typeof session.subscription === 'string' ? session.subscription : session.subscription.id;
      hintedUserId = session.client_reference_id ?? null;
      break;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed':
      subscriptionId = event.data.object.id;
      break;
    case 'invoice.payment_failed':
    case 'invoice.paid':
      subscriptionId = invoiceSubscriptionId(event.data.object);
      break;
    default:
      return 'ignored';
  }
  if (!subscriptionId) return 'ignored';
  // Fetched now, not read from the event: events arrive more than once and
  // out of order, and what the account gets is what Stripe holds at this
  // moment. A deleted subscription is still returned, as canceled.
  const outcome = await syncSubscription(await client.subscriptions.retrieve(subscriptionId), hintedUserId);
  if (outcome === 'synced' && event.type === 'invoice.paid') {
    const invoice = event.data.object;
    await recordEarning(adminPool, subscriptionId, invoice.id, invoice.currency, invoice.amount_paid,
      invoice.status_transitions?.paid_at ?? event.created,invoice.billing_reason==null?null:invoice.billing_reason==='subscription_cycle');
  }
  return outcome;
}

/** Outcomes that a retry cannot change. Recorded as failed, answered 200. */
const UNRESOLVABLE = new Set<Handled>(['unknown_user', 'unknown_price', 'conflict', 'unknown_practice', 'duplicate_subscription']);

/**
 * Stripe's webhook. Registered before the JSON body parser: the signature is
 * over the exact bytes Stripe sent, and a parsed-and-reserialised body does
 * not verify.
 */
export function stripeWebhookRoute(app: Express): void {
  app.post(
    '/billing/webhook',
    limiter(600, 60_000),
    express.raw({ type: () => true, limit: '1mb' }),
    async (req: Request, res) => {
      const client = stripe();
      const secret = config.STRIPE_WEBHOOK_SECRET;
      if (!client || !secret) return void res.status(503).json(NOT_CONFIGURED);

      const signature = req.headers['stripe-signature'];
      let event: Stripe.Event;
      try {
        if (typeof signature !== 'string' || !Buffer.isBuffer(req.body)) throw new Error('unsigned');
        event = client.webhooks.constructEvent(req.body, signature, secret);
      } catch {
        // No detail: this route answers anyone, and the only caller with a
        // use for the reason can read it in the Stripe dashboard.
        return void res.status(400).json({ error: 'Signature could not be verified.' });
      }

      // One delivery of an event works on it at a time. A delivery that
      // failed, or one that was claimed and never finished, can be claimed
      // again; a finished one is acknowledged without repeating it.
      const claimed = await adminPool.query(
        `INSERT INTO public.stripe_webhook_events AS e (event_id, event_type, status, received_at)
         VALUES ($1, $2, 'processing', now())
         ON CONFLICT (event_id) DO UPDATE
           SET status = 'processing', last_error = NULL, received_at = now(), processed_at = NULL
         WHERE e.status = 'failed'
            OR (e.status = 'processing' AND e.received_at < now() - interval '5 minutes')
         RETURNING e.event_id`,
        [event.id, event.type],
      );
      if (claimed.rowCount !== 1) {
        const { rows } = await adminPool.query<{ status: string }>(
          'SELECT status FROM public.stripe_webhook_events WHERE event_id = $1',
          [event.id],
        );
        // Still being worked on by another delivery: not acknowledged, so
        // Stripe sends it again if that one fails.
        if (rows[0]?.status === 'processing') return void res.status(409).json({ error: 'This event is being processed.' });
        return void res.json({ received: true, duplicate: true });
      }

      const finish = (status: 'processed' | 'failed', reason: string | null) =>
        adminPool.query(
          `UPDATE public.stripe_webhook_events
              SET status = $2, last_error = $3, processed_at = now()
            WHERE event_id = $1`,
          [event.id, status, reason],
        );

      let handled: Handled;
      try {
        handled = await handleEvent(client, event);
      } catch (error) {
        const reason = stripeFailure(error);
        await finish('failed', reason).catch(() => undefined);
        if (isMissing(error)) {
          // The subscription no longer exists at Stripe. Nothing to apply.
          req.log.warn({ eventId: event.id, eventType: event.type }, 'billing: webhook names a subscription Stripe no longer has');
          return void res.json({ received: true, outcome: 'missing' });
        }
        // Stripe was unreachable, or the database was. Not acknowledged, so
        // the event is delivered again.
        req.log.error({ eventId: event.id, eventType: event.type, reason }, 'billing: webhook could not be applied');
        return void res.status(500).json({ error: 'The event could not be applied yet.' });
      }

      if (UNRESOLVABLE.has(handled)) {
        await finish('failed', handled);
        req.log.warn({ eventId: event.id, eventType: event.type, outcome: handled }, 'billing: webhook was not applied to any account');
      } else {
        await finish('processed', null);
      }
      res.json({ received: true, outcome: handled });
    },
  );
}
