import type Stripe from 'stripe';

export const planIntervals = {
  pro_monthly: 'month', pro_yearly: 'year', clinic_monthly: 'month', clinic_staff_monthly: 'month',
} as const;
export type CheckoutPlan = keyof typeof planIntervals;
type Interval = typeof planIntervals[CheckoutPlan];
export type CheckoutQuote = { amount: number; currency: 'cad'; interval: Interval };
export type CheckoutPrices = Partial<Record<CheckoutPlan, CheckoutQuote>>;

/** Only quote a flat Canadian subscription price we can actually describe. */
export function checkoutQuote(price: Stripe.Price, interval: Interval): CheckoutQuote | null {
  const cents = price.unit_amount;
  if (!price.active || price.currency !== 'cad' || price.type !== 'recurring' ||
      price.billing_scheme !== 'per_unit' || price.transform_quantity || price.custom_unit_amount ||
      price.recurring?.interval !== interval || price.recurring.interval_count !== 1 ||
      price.recurring.usage_type !== 'licensed' || cents == null || !Number.isSafeInteger(cents) || cents < 0 ||
      (price.unit_amount_decimal != null && Number(price.unit_amount_decimal) !== cents)) return null;
  return { amount: cents / 100, currency: 'cad', interval };
}

/** Only server-selected checkout IDs are read. Coalesce visits; don't keep failed lookups for long. */
export function makePriceReader(retrieve: (id: string) => Promise<Stripe.Price>, now = Date.now) {
  const cache = new Map<CheckoutPlan, { id: string; until: number; result: Promise<CheckoutQuote | null> }>();
  return async (ids: Partial<Record<CheckoutPlan, string | undefined>>): Promise<CheckoutPrices> => {
    const prices: CheckoutPrices = {};
    await Promise.all((Object.keys(planIntervals) as CheckoutPlan[]).map(async key => {
      const id = ids[key];
      if (!id) return;
      let entry = cache.get(key);
      if (!entry || entry.id !== id || entry.until <= now()) {
        const result = retrieve(id).then(p => p.id === id ? checkoutQuote(p, planIntervals[key]) : null).catch(() => null);
        const next = { id, until: Infinity, result };
        cache.set(key, next);
        void result.then(quote => { next.until = now() + (quote ? 60_000 : 10_000); });
        entry = next;
      }
      const quote = await entry.result;
      if (quote) prices[key] = quote;
    }));
    return prices;
  };
}
