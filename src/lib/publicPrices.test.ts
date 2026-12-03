import { describe, expect, it } from 'vitest';
import { parsePublicPrices, priceLabel } from './publicPrices';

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
  it.each([undefined, null, {}, { pro_monthly: { amount: 79, currency: 'cad', interval: 'year' } },
    { pro_monthly: { amount: null, currency: 'cad', interval: 'month' } }, { pro_monthly: '50' }])('does not invent a quote', value => {
    expect(priceLabel('en', parsePublicPrices(value), 'pro_monthly')).toBeNull();
  });
});
