/**
 * Read-only deployment check for GPTDoc's Stripe subscription bridge.
 *
 *   npm run billing:check
 *   npm run billing:check -- --require-live
 *
 * It deliberately prints no credentials, customer data, or Stripe object IDs.
 */
import pg from 'pg';
import Stripe from 'stripe';
import { databaseTls } from '../src/databaseTls.js';

const requireLive = process.argv.includes('--require-live');
const expectedCurrency = 'cad';
const failures: string[] = [];
const successes: string[] = [];

function value(name: string): string | undefined {
  const result = process.env[name]?.trim();
  return result || undefined;
}

function pass(message: string): void {
  successes.push(message);
}

function fail(message: string): void {
  failures.push(message);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

const secretKey = value('STRIPE_SECRET_KEY');
const webhookSecret = value('STRIPE_WEBHOOK_SECRET');
const webhookUrl = value('STRIPE_WEBHOOK_URL');
const monthlyPriceId = value('STRIPE_PRO_MONTHLY_PRICE_ID') ?? value('STRIPE_PRO_PRICE_ID');
const yearlyPriceId = value('STRIPE_PRO_YEARLY_PRICE_ID');
// Optional: the clinic plan is offered only when this is set.
const clinicPriceId = value('STRIPE_CLINIC_MONTHLY_PRICE_ID');
// Optional: office staff seats are offered only when this is set.
const staffPriceId = value('STRIPE_CLINIC_STAFF_MONTHLY_PRICE_ID');
const databaseUrl = value('DATABASE_ADMIN_URL') ?? value('DATABASE_URL');

const liveMode = secretKey?.startsWith('sk_live_') ?? false;
const testMode = secretKey?.startsWith('sk_test_') ?? false;

if (!secretKey) fail('STRIPE_SECRET_KEY is missing.');
else if (!liveMode && !testMode) fail('STRIPE_SECRET_KEY is not a standard Stripe secret key.');
else if (requireLive && !liveMode) fail('Stripe is in test mode; --require-live requires an sk_live_ key.');
else pass(`Stripe secret key is configured in ${liveMode ? 'live' : 'test'} mode.`);

if (!webhookSecret) fail('STRIPE_WEBHOOK_SECRET is missing.');
else if (!webhookSecret.startsWith('whsec_')) fail('STRIPE_WEBHOOK_SECRET is not a Stripe endpoint signing secret.');
else pass('Stripe webhook signing secret is configured.');

if (!webhookUrl) fail('STRIPE_WEBHOOK_URL is missing.');
else {
  try {
    const parsed = new URL(webhookUrl);
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost') {
      fail('STRIPE_WEBHOOK_URL must use HTTPS outside localhost.');
    } else if (parsed.pathname.replace(/\/$/, '') !== '/billing/webhook') {
      fail('STRIPE_WEBHOOK_URL must end with /billing/webhook.');
    } else {
      pass(`Webhook URL is ${parsed.origin}/billing/webhook.`);
    }
  } catch {
    fail('STRIPE_WEBHOOK_URL is not a valid URL.');
  }
}

if (!monthlyPriceId) fail('STRIPE_PRO_MONTHLY_PRICE_ID (or legacy STRIPE_PRO_PRICE_ID) is missing.');
// Annual is legacy and optional. Leaving this unset is the expected
// production value; monthly checkout still works.
if (yearlyPriceId) pass('STRIPE_PRO_YEARLY_PRICE_ID is set; annual checkout remains available as a legacy option.');
else pass('STRIPE_PRO_YEARLY_PRICE_ID is not set; annual billing is not offered.');

const stripe = secretKey && (liveMode || testMode) ? new Stripe(secretKey) : null;

if (stripe) {
  try {
    await stripe.accounts.retrieve();
    pass('Stripe accepted the secret key.');
  } catch (error) {
    fail(`Stripe rejected the secret key: ${errorMessage(error)}`);
  }

  const expectedPrices = [
    { label: 'monthly', id: monthlyPriceId, amount: 7_900, interval: 'month' as const },
    ...(yearlyPriceId ? [{ label: 'yearly (legacy)', id: yearlyPriceId, amount: 50_000, interval: 'year' as const }] : []),
    ...(clinicPriceId ? [{ label: 'clinic doctor seat', id: clinicPriceId, amount: 7_900, interval: 'month' as const }] : []),
    ...(staffPriceId ? [{ label: 'office staff (admin/assistant) seat', id: staffPriceId, amount: 4_900, interval: 'month' as const }] : []),
  ];
  if (!clinicPriceId) pass('STRIPE_CLINIC_MONTHLY_PRICE_ID is not set; the clinic plan is not offered.');
  if (!staffPriceId) pass('STRIPE_CLINIC_STAFF_MONTHLY_PRICE_ID is not set; office staff seats are not offered.');

  for (const expected of expectedPrices) {
    if (!expected.id) continue;
    try {
      const price = await stripe.prices.retrieve(expected.id);
      const problems: string[] = [];
      if (!price.active) problems.push('inactive');
      if (price.livemode !== liveMode) problems.push('belongs to the wrong Stripe mode');
      if (price.currency.toLowerCase() !== expectedCurrency) problems.push(`currency is ${price.currency.toUpperCase()}, expected ${expectedCurrency.toUpperCase()}`);
      if (price.unit_amount !== expected.amount) problems.push(`amount is ${price.unit_amount ?? 'unset'} cents, expected ${expected.amount}`);
      if (price.type !== 'recurring' || price.recurring?.interval !== expected.interval || price.recurring.interval_count !== 1) {
        problems.push(`billing interval is not every ${expected.interval}`);
      }
      if (problems.length) fail(`Stripe ${expected.label} price is invalid: ${problems.join('; ')}.`);
      else pass(`Stripe ${expected.label} price is active at ${expectedCurrency.toUpperCase()} $${(expected.amount / 100).toFixed(2)} per ${expected.interval}.`);
    } catch (error) {
      fail(`Stripe ${expected.label} price could not be retrieved: ${errorMessage(error)}`);
    }
  }

  if (webhookUrl) {
    try {
      const endpoints = await stripe.webhookEndpoints.list({ limit: 100 });
      const normalize = (url: string) => url.replace(/\/$/, '');
      const endpoint = endpoints.data.find((item) => normalize(item.url) === normalize(webhookUrl));
      if (!endpoint) {
        fail('No Stripe webhook endpoint matches STRIPE_WEBHOOK_URL in this Stripe mode.');
      } else {
        const requiredEvents = [
          'checkout.session.completed',
          'customer.subscription.created',
          'customer.subscription.updated',
          'customer.subscription.deleted',
          'invoice.payment_failed',
        ];
        const acceptsAll = endpoint.enabled_events.includes('*');
        const missingEvents = acceptsAll ? [] : requiredEvents.filter((event) => !endpoint.enabled_events.includes(event));
        if (endpoint.status !== 'enabled') fail('The matching Stripe webhook endpoint is disabled.');
        if (endpoint.livemode !== liveMode) fail('The matching Stripe webhook endpoint belongs to the wrong Stripe mode.');
        if (missingEvents.length) fail(`The Stripe webhook endpoint is missing events: ${missingEvents.join(', ')}.`);
        if (endpoint.status === 'enabled' && endpoint.livemode === liveMode && !missingEvents.length) {
          pass('Stripe webhook endpoint is enabled with every event GPTDoc handles.');
        }
      }
    } catch (error) {
      fail(`Stripe webhook endpoint could not be verified: ${errorMessage(error)}`);
    }
  }

  try {
    const configurations = await stripe.billingPortal.configurations.list({ active: true, is_default: true, limit: 10 });
    const portal = configurations.data.find((item) => item.active && item.is_default && item.livemode === liveMode);
    if (!portal) fail('No active default Stripe Billing Portal configuration exists in this Stripe mode.');
    else pass('An active default Stripe Billing Portal configuration exists.');
  } catch (error) {
    fail(`Stripe Billing Portal configuration could not be verified: ${errorMessage(error)}`);
  }
}

if (!databaseUrl) {
  fail('DATABASE_ADMIN_URL or DATABASE_URL is missing; the billing catalogue cannot be verified.');
} else {
  const client = new pg.Client({ connectionString: databaseUrl, ssl: databaseTls() });
  try {
    await client.connect();
    const result = await client.query<{
      key: string;
      amount_cents: number;
      currency: string;
      billing_interval: string | null;
      is_active: boolean;
    }>(`
      SELECT key, amount_cents, currency, billing_interval, is_active
        FROM public.gptdoc_plans
       WHERE key IN ('pro_monthly', 'pro_yearly', 'clinic_monthly', 'clinic_staff_monthly')
       ORDER BY key`);
    const expected = new Map<string, { amount: number; interval: string; active: boolean }>([
      ['pro_monthly', { amount: 7_900, interval: 'month', active: true }],
      // Retained for existing annual subscribers, no longer sold (migration 0115).
      ['pro_yearly', { amount: 50_000, interval: 'year', active: false }],
    ]);
    if (clinicPriceId) expected.set('clinic_monthly', { amount: 7_900, interval: 'month', active: true });
    if (staffPriceId) expected.set('clinic_staff_monthly', { amount: 4_900, interval: 'month', active: true });
    for (const [key, plan] of expected) {
      const row = result.rows.find((candidate) => candidate.key === key);
      if (!row) fail(`PostgreSQL plan ${key} is missing.`);
      else if (row.is_active !== plan.active || row.amount_cents !== plan.amount || row.currency.toLowerCase() !== expectedCurrency || row.billing_interval !== plan.interval) {
        fail(`PostgreSQL plan ${key} does not match the approved ${plan.active ? 'active' : 'inactive'} ${expectedCurrency.toUpperCase()} price and interval.`);
      } else {
        pass(`PostgreSQL plan ${key} matches the approved catalogue.`);
      }
    }

    const failedEvents = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM public.stripe_webhook_events WHERE status = 'failed'`,
    );
    const failedCount = failedEvents.rows[0]?.count ?? 0;
    if (failedCount > 0) fail(`PostgreSQL contains ${failedCount} failed Stripe webhook event(s); inspect and replay them before launch.`);
    else pass('PostgreSQL has no failed Stripe webhook events.');
  } catch (error) {
    fail(`PostgreSQL billing state could not be verified: ${errorMessage(error)}`);
  } finally {
    await client.end().catch(() => undefined);
  }
}

console.log('\nGPTDoc billing readiness');
for (const success of successes) console.log(`  PASS  ${success}`);
for (const failure of failures) console.error(`  FAIL  ${failure}`);
console.log(`\n${successes.length} passed; ${failures.length} failed.`);

if (failures.length) process.exitCode = 1;
