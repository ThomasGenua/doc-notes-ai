const intervals = { pro_monthly: 'month', pro_yearly: 'year', clinic_monthly: 'month', clinic_staff_monthly: 'month' } as const;
export type PublicPrices = Partial<Record<keyof typeof intervals, { amount: number; currency: 'cad'; interval: 'month' | 'year' }>>;

/** Old deployments return no prices. Never treat a missing, invalid or unsupported price as zero. */
export function parsePublicPrices(value: unknown): PublicPrices {
  const result: PublicPrices = {};
  if (!value || typeof value !== 'object') return result;
  for (const key of Object.keys(intervals) as (keyof typeof intervals)[]) {
    const item = (value as Record<string, unknown>)[key];
    if (!item || typeof item !== 'object') continue;
    const { amount, currency, interval } = item as Record<string, unknown>;
    if (typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 && currency === 'cad' && interval === intervals[key]) {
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
  return fr ? `${amount} $ CAD${unit}/${period}` : `CAD $${amount}${unit}/${period}`;
}

export const unconfirmedPrice = (language: string) => language === 'fr'
  ? 'Tarif non confirmé. Vérifiez le prix au moment de l’abonnement.'
  : 'Current price unavailable. Confirm the price at checkout.';
