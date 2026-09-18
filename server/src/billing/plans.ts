export type GptdocPlanKey = 'free' | 'pro_monthly' | 'pro_yearly';

export function checkoutIsConfigured(
  secretKey: string | undefined,
  proPriceId: string | undefined,
): boolean {
  return Boolean(secretKey && proPriceId);
}

export function planKeyForStripePrice(
  priceId: string | null | undefined,
  proPriceId: string | undefined,
): GptdocPlanKey {
  if (priceId && priceId === proPriceId) return 'pro_monthly';
  return 'free';
}
