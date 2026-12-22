import Stripe from 'stripe';
import { config } from '../config.js';
import { checkoutIsConfigured } from './plans.js';
import { makePriceReader, type CheckoutPlan, type QuoteCurrency } from './checkout-prices.js';

/**
 * The one Stripe client, for GPTDoc's own subscription.
 *
 * Null when no secret key is configured: every caller treats that as "billing
 * is not set up here" and says so, instead of failing at the first request.
 */
type ApiBase = { host: string; port: number; protocol: 'http' | 'https' };
let standIn: ApiBase | null = null;
let client: Stripe | null = null;

export function stripe(): Stripe | null {
  if (!config.STRIPE_SECRET_KEY) return null;
  client ??= new Stripe(config.STRIPE_SECRET_KEY, { maxNetworkRetries: 1, timeout: 20_000, ...(standIn ?? {}) });
  return client;
}

/**
 * Points the client at a stand-in for Stripe's API. For tests: nothing reads
 * this from the environment, so a deployment cannot be aimed anywhere else.
 */
export function useStripeStandIn(base: ApiBase | null): void {
  standIn = base;
  client = null;
}

/** Stripe's own word for why a call failed; never its message, which can quote what was sent. */
export function stripeFailure(error: unknown): string {
  const e = error as { type?: unknown; code?: unknown };
  return [e.type, e.code].filter((part): part is string => typeof part === 'string').join(':') || 'error';
}

/** What was asked for no longer exists at Stripe. */
export const isMissing = (error: unknown): boolean => (error as { code?: unknown }).code === 'resource_missing';

/** STRIPE_PRO_PRICE_ID is the monthly price's older name. */
export function monthlyPriceId(): string | undefined {
  return config.STRIPE_PRO_MONTHLY_PRICE_ID ?? config.STRIPE_PRO_PRICE_ID;
}

export function yearlyPriceId(): string | undefined {
  return config.STRIPE_PRO_YEARLY_PRICE_ID;
}

/**
 * Checkout needs the webhook secret as well as the key and prices: a payment
 * the webhook cannot confirm is money taken for access that never arrives.
 */
export function checkoutAvailable(): boolean {
  return checkoutIsConfigured(
    config.STRIPE_SECRET_KEY,
    config.STRIPE_WEBHOOK_SECRET,
    monthlyPriceId(),
    yearlyPriceId(),
  );
}

export function clinicPriceId(): string | undefined {
  return config.STRIPE_CLINIC_MONTHLY_PRICE_ID;
}

/** The clinic plan needs the same key and webhook as the individual plans, and its own price. */
export function clinicCheckoutAvailable(): boolean {
  return Boolean(config.STRIPE_SECRET_KEY && config.STRIPE_WEBHOOK_SECRET && clinicPriceId());
}

export function staffPriceId(): string | undefined {
  return config.STRIPE_CLINIC_STAFF_MONTHLY_PRICE_ID;
}

/** Office staff seats need the same key and webhook as every other plan, and their own price. */
export function staffCheckoutAvailable(): boolean {
  return Boolean(config.STRIPE_SECRET_KEY && config.STRIPE_WEBHOOK_SECRET && staffPriceId());
}

const readPrices = makePriceReader(id => stripe()!.prices.retrieve(id, { expand: ['currency_options'] }, { timeout: 2500, maxNetworkRetries: 0 }));

/** Read the very same IDs as the checkout handlers, never product defaults or historical DB amounts. */
export function checkoutPrices(activePlans: readonly string[], currency: QuoteCurrency = 'cad') {
  const ids: Partial<Record<CheckoutPlan, string | undefined>> = {
    pro_monthly: checkoutAvailable() ? monthlyPriceId() : undefined,
    pro_yearly: checkoutAvailable() ? yearlyPriceId() : undefined,
    clinic_monthly: clinicCheckoutAvailable() ? clinicPriceId() : undefined,
    clinic_staff_monthly: staffCheckoutAvailable() ? staffPriceId() : undefined,
  };
  for (const key of Object.keys(ids) as CheckoutPlan[]) if (!activePlans.includes(key)) delete ids[key];
  return readPrices(ids, currency);
}

/** Where the browser app lives, for the pages Stripe sends the clinician back to. */
export function appReturnUrl(outcome: 'success' | 'cancelled' | 'portal'): string {
  const base = (config.APP_URL ?? 'http://localhost:5173').replace(/\/$/, '');
  return `${base}/app?billing=${outcome}`;
}
