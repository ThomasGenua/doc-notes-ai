import type { PlatformRole } from '../authz/accountCapabilities.js';

const ACCOUNT_PLANS = {
  doctor: ['pro_monthly', 'pro_yearly'],
  admin_staff: ['admin_monthly', 'admin_yearly'],
} as const;

export const PAID_PLAN_KEYS = [...ACCOUNT_PLANS.doctor, ...ACCOUNT_PLANS.admin_staff] as const;
export type GptdocPlanKey = typeof PAID_PLAN_KEYS[number];
export type StripePrices = Record<GptdocPlanKey, string | undefined>;

export function plansForAccount(role: PlatformRole): readonly [GptdocPlanKey, GptdocPlanKey] {
  return role === 'admin_staff' ? ACCOUNT_PLANS.admin_staff : ACCOUNT_PLANS.doctor;
}

export function isPaidPlanKey(value: unknown): value is GptdocPlanKey {
  return PAID_PLAN_KEYS.some(key => key === value);
}

export function hasPaidPlan(role: PlatformRole, status: string | undefined, plan: string | undefined): boolean {
  return isPaidSubscriptionStatus(status) && isPaidPlanKey(plan) && plansForAccount(role).includes(plan);
}

export function checkoutIsConfigured(
  secretKey: string | undefined,
  webhookSecret: string | undefined,
  monthlyPriceId: string | undefined,
  yearlyPriceId: string | undefined,
): boolean {
  return Boolean(secretKey && webhookSecret && monthlyPriceId && yearlyPriceId);
}

export function planKeyForStripePrice(
  priceId: string | null | undefined,
  prices: StripePrices,
): GptdocPlanKey | null {
  return priceId ? PAID_PLAN_KEYS.find(key => prices[key] === priceId) ?? null : null;
}

export function isPaidSubscriptionStatus(status: string | null | undefined): boolean {
  return status === 'active' || status === 'trialing';
}

/** States that represent a subscription which was successfully established. */
export function isManageableSubscriptionStatus(status: string | null | undefined): boolean {
  return isPaidSubscriptionStatus(status) || status === 'past_due' || status === 'unpaid' || status === 'paused';
}
