import { describe, expect, it } from 'vitest';
import { clinicTotal, parsePublicPrices, priceLabel } from './publicPrices';

describe('public checkout price labels', () => {
  it('keeps the cadence, cents and seat unit in English and French', () => {
    const q = { amount: 50.25, currency: 'cad', interval: 'month' };
    const prices = parsePublicPrices({ pro_monthly: q, pro_yearly: { ...q, amount: 500, interval: 'year' },
      clinic_monthly: q, clinic_staff_monthly: q });
    expect(priceLabel('en', prices, 'pro_monthly')).toBe('CAD $50.25/month');
    expect(priceLabel('fr', prices, 'clinic_monthly')).toBe('50,25 $ CAD par clinicien/mois');
    expect(priceLabel('en', prices, 'pro_yearly')).toBe('CAD $500/year');
    expect(priceLabel('en', prices, 'clinic_staff_monthly')).toBe('CAD $50.25 per staff member/month');
  });
  it('adds up what a clinic would pay, to the cent, and only from prices it has', () => {
    const at = (amount: number, currency = 'cad') => ({ amount, currency, interval: 'month' });
    const prices = parsePublicPrices({ clinic_monthly: at(79), clinic_staff_monthly: at(49) });
    expect(clinicTotal('en', prices, 3, 2)).toBe('CAD $335/month');
    expect(clinicTotal('fr', prices, 1, 0)).toBe('79 $ CAD/mois');
    expect(clinicTotal('en', parsePublicPrices({ clinic_monthly: at(62.1) }), 3, 0)).toBe('CAD $186.30/month');
    expect(clinicTotal('en', parsePublicPrices({ clinic_monthly: at(79) }), 3, 1)).toBeNull();
    expect(clinicTotal('en', parsePublicPrices({ clinic_staff_monthly: at(49) }), 1, 1)).toBeNull();
    expect(clinicTotal('en', parsePublicPrices({ clinic_staff_monthly: at(49) }), 0, 3)).toBe('CAD $147/month');
    expect(clinicTotal('en', prices, 0, 0)).toBeNull();
    for (const count of [-1, 1.5, 501, NaN, Infinity]) {
      expect(clinicTotal('en', prices, count, 1)).toBeNull();
      expect(clinicTotal('en', prices, 1, count)).toBeNull();
    }
    expect(clinicTotal('en', { ...prices, clinic_staff_monthly: { amount: 49, currency: 'usd', interval: 'month' } }, 1, 1)).toBeNull();
  });
  it.each([undefined, null, {}, { pro_monthly: { amount: 79, currency: 'cad', interval: 'year' } },
    { pro_monthly: { amount: null, currency: 'cad', interval: 'month' } }, { pro_monthly: '50' }])('does not invent a quote', value => {
    expect(priceLabel('en', parsePublicPrices(value), 'pro_monthly')).toBeNull();
  });
});
