import { MAX_SEATS } from './seatCount';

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

function money(language: string, value: number, currency: 'cad' | 'usd' | 'gbp'): string {
  const fr = language === 'fr';
  const amount = value.toLocaleString(fr ? 'fr-CA' : 'en-CA', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 });
  const symbol = currency === 'gbp' ? '£' : '$';
  const code = currency.toUpperCase();
  return fr ? `${amount} ${symbol} ${code}` : `${code} ${symbol}${amount}`;
}

export function priceLabel(language: string, prices: PublicPrices, key: keyof PublicPrices): string | null {
  const price = prices[key];
  if (!price) return null;
  const fr = language === 'fr';
  const unit = key === 'clinic_monthly' ? (fr ? ' par clinicien' : ' per clinician')
    : key === 'clinic_staff_monthly' ? (fr ? ' par membre du personnel' : ' per staff member') : '';
  const period = price.interval === 'year' ? (fr ? 'an' : 'year') : (fr ? 'mois' : 'month');
  return `${money(language, price.amount, price.currency)}${unit}/${period}`;
}

/** What a clinic would pay a month for these seats. Null when a price it needs is not known. */
export function clinicTotal(language: string, prices: PublicPrices, clinicians: number, staff: number): string | null {
  if (![clinicians, staff].every(count => Number.isInteger(count) && count >= 0 && count <= MAX_SEATS)) return null;
  const clinician = clinicians > 0 ? prices.clinic_monthly : undefined;
  const office = staff > 0 ? prices.clinic_staff_monthly : undefined;
  const currency = clinician?.currency ?? office?.currency;
  if (!currency || (clinicians && !clinician) || (staff && office?.currency !== currency)) return null;
  // In cents: 62.10 three times is 186.29999999999998 in dollars.
  const cents = Math.round((clinician?.amount ?? 0) * 100) * clinicians + Math.round((office?.amount ?? 0) * 100) * staff;
  return `${money(language, cents / 100, currency)}/${language === 'fr' ? 'mois' : 'month'}`;
}

export const unconfirmedPrice = (language: string) => language === 'fr'
  ? 'Tarif non confirmé. Vérifiez le prix au moment de l’abonnement.'
  : 'Current price unavailable. Confirm the price at checkout.';
