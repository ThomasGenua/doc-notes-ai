export type GptdocPlanKey = 'pro_monthly' | 'pro_yearly';

export function checkoutIsConfigured(
  secretKey: string | undefined,
  monthlyPriceId: string | undefined,
  yearlyPriceId: string | undefined,
): boolean {
  return Boolean(secretKey && monthlyPriceId && yearlyPriceId);
}

export function planKeyForStripePrice(
  priceId: string | null | undefined,
  monthlyPriceId: string | undefined,
  yearlyPriceId: string | undefined,
): GptdocPlanKey | null {
  if (priceId && monthlyPriceId && priceId === monthlyPriceId) return 'pro_monthly';
  if (priceId && yearlyPriceId && priceId === yearlyPriceId) return 'pro_yearly';
  return null;
}

export function isPaidSubscriptionStatus(status: string | null | undefined): boolean {
  return status === 'active';
}
