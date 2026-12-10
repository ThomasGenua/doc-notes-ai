import type Stripe from 'stripe';

export const planIntervals = {
  pro_monthly: 'month', pro_yearly: 'year', clinic_monthly: 'month', clinic_staff_monthly: 'month',
} as const;
export type CheckoutPlan = keyof typeof planIntervals;
type Interval = typeof planIntervals[CheckoutPlan];
export type QuoteCurrency = 'cad' | 'usd' | 'gbp';
export function billingCurrency(country: string | null | undefined): QuoteCurrency {
  if (country === 'US') return 'usd';
  if (country === 'GB') return 'gbp';
  return 'cad';
}
export type CheckoutQuote = { amount: number; currency: QuoteCurrency; interval: Interval };
export type CheckoutPrices = Partial<Record<CheckoutPlan, CheckoutQuote>>;

/** Quote the exact settlement currency configured on the recurring Stripe Price. */
export function checkoutQuote(price: Stripe.Price, interval: Interval, currency: QuoteCurrency = 'cad'): CheckoutQuote | null {
  const option = price.currency === currency ? price : price.currency_options?.[currency];
  if (!option || option.custom_unit_amount) return null;
  const cents = option.unit_amount;
  if (!price.active || price.type !== 'recurring' ||
      price.billing_scheme !== 'per_unit' || price.transform_quantity || price.custom_unit_amount ||
      price.recurring?.interval !== interval || price.recurring.interval_count !== 1 ||
      price.recurring.usage_type !== 'licensed' || cents == null || !Number.isSafeInteger(cents) || cents < 0 ||
      (option.unit_amount_decimal != null && Number(option.unit_amount_decimal) !== cents)) return null;
  return { amount: cents / 100, currency, interval };
}

/** Only server-selected checkout IDs are read. Coalesce visits; don't keep failed lookups for long. */
export function makePriceReader(retrieve: (id: string) => Promise<Stripe.Price>, now = Date.now) {
  const cache = new Map<CheckoutPlan, { id: string; until: number; result: Promise<Stripe.Price | null> }>();
  return async (ids: Partial<Record<CheckoutPlan, string | undefined>>, currency: QuoteCurrency = 'cad'): Promise<CheckoutPrices> => {
    const prices: CheckoutPrices = {};
    await Promise.all((Object.keys(planIntervals) as CheckoutPlan[]).map(async key => {
      const id = ids[key];
      if (!id) return;
      let entry = cache.get(key);
      if (!entry || entry.id !== id || entry.until <= now()) {
        const result = retrieve(id).then(p => p.id === id ? p : null).catch(() => null);
        const next = { id, until: Infinity, result };
        cache.set(key, next);
        void result.then(quote => { next.until = now() + (quote ? 60_000 : 10_000); });
        entry = next;
      }
      const price = await entry.result;
      const quote = price && checkoutQuote(price, planIntervals[key], currency);
      if (quote) prices[key] = quote;
    }));
    return prices;
  };
}
