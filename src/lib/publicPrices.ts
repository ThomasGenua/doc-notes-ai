const intervals = { pro_monthly: 'month', pro_yearly: 'year', clinic_monthly: 'month', clinic_staff_monthly: 'month' } as const;
export type PublicPrices = Partial<Record<keyof typeof intervals, { amount: number; currency: 'cad' | 'usd' | 'gbp'; interval: 'month' | 'year' }>>;

/** Old deployments return no prices. Never treat a missing, invalid or unsupported price as zero. */
export function parsePublicPrices(value: unknown, expectedCurrency?: 'cad' | 'usd' | 'gbp'): PublicPrices {
  const result: PublicPrices = {};
  if (!value || typeof value !== 'object') return result;
  for (const key of Object.keys(intervals) as (keyof typeof intervals)[]) {
    const item = (value as Record<string, unknown>)[key];
    if (!item || typeof item !== 'object') continue;
    const { amount, currency, interval } = item as Record<string, unknown>;
    if (typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 && (!expectedCurrency || currency===expectedCurrency) && (currency === 'cad' || currency === 'usd' || currency === 'gbp') && interval === intervals[key]) {
      result[key] = { amount, currency, interval: intervals[key] };
    }
  }
  return result;
}

export function priceLabel(language: string, prices: PublicPrices, key: keyof PublicPrices): string | null {
  const price = prices[key];
  if (!price) return null;
  const fr = language === 'fr';
  const amount = price.amount.toLocaleString(fr ? 'fr-CA' : 'en-CA', { minimumFractionDigits: Number.isInteger(price.amount) ? 0 : 2, maximumFractionDigits: 2 });
  const unit = key === 'clinic_monthly' ? (fr ? ' par clinicien' : ' per clinician')
    : key === 'clinic_staff_monthly' ? (fr ? ' par membre du personnel' : ' per staff member') : '';
  const period = price.interval === 'year' ? (fr ? 'an' : 'year') : (fr ? 'mois' : 'month');
  const symbol = price.currency === 'gbp' ? '£' : '$';
  const code = price.currency.toUpperCase();
  return fr ? `${amount} ${symbol} ${code}${unit}/${period}` : `${code} ${symbol}${amount}${unit}/${period}`;
}

export const unconfirmedPrice = (language: string) => language === 'fr'
  ? 'Tarif non confirmé. Vérifiez le prix au moment de l’abonnement.'
  : 'Current price unavailable. Confirm the price at checkout.';
