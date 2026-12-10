import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkoutIsConfigured,
  hasPaidPlan,
  PAID_PLAN_KEYS,
  plansForAccount,
  isManageableSubscriptionStatus,
  isPaidSubscriptionStatus,
  planKeyForStripePrice,
} from './plans.js';

describe('GPTDoc subscription configuration', () => {
  it('requires the API key, webhook secret, and both paid price IDs before enabling checkout', () => {
    assert.equal(checkoutIsConfigured('sk_test', 'whsec_test', 'price_m', 'price_y'), true);
    assert.equal(checkoutIsConfigured(undefined, 'whsec_test', 'price_m', 'price_y'), false);
    assert.equal(checkoutIsConfigured('sk_test', undefined, 'price_m', 'price_y'), false);
    assert.equal(checkoutIsConfigured('sk_test', 'whsec_test', 'price_m', undefined), false);
  });

  const prices = {
    pro_monthly: 'price_doctor_month', pro_yearly: 'price_doctor_year',
    admin_monthly: 'price_staff_month', admin_yearly: 'price_staff_year',
  };

  for (const key of PAID_PLAN_KEYS) {
    it(`maps the configured Stripe price for ${key}`, () => {
      assert.equal(planKeyForStripePrice(prices[key], prices), key);
    });
    it(`grants active ${key} access only to the matching account type`, () => {
      for (const role of ['doctor', 'admin_staff'] as const) {
        assert.equal(hasPaidPlan(role, 'active', key), plansForAccount(role).includes(key));
        assert.equal(hasPaidPlan(role, 'trialing', key), plansForAccount(role).includes(key));
        assert.equal(hasPaidPlan(role, 'past_due', key), false);
        assert.equal(hasPaidPlan(role, 'active', 'free'), false);
      }
    });
  }
  it('does not identify an unset or unknown price', () => {
    assert.equal(planKeyForStripePrice(null, prices), null);
    assert.equal(planKeyForStripePrice('price_unknown', prices), null);
    assert.equal(planKeyForStripePrice(prices.admin_monthly, { ...prices, admin_monthly: undefined }), null);
  });

  it('grants plan access for active and trialing subscriptions only', () => {
    for (const status of ['active', 'trialing']) assert.equal(isPaidSubscriptionStatus(status), true);
    for (const status of ['inactive', 'past_due', 'unpaid', 'paused', 'incomplete', 'incomplete_expired', 'canceled']) {
      assert.equal(isPaidSubscriptionStatus(status), false);
    }
  });

  it('does not offer plan management for incomplete or cancelled checkouts', () => {
    assert.equal(isManageableSubscriptionStatus('active'), true);
    for (const status of ['trialing', 'past_due', 'unpaid', 'paused']) assert.equal(isManageableSubscriptionStatus(status), true);
    assert.equal(isManageableSubscriptionStatus('incomplete'), false);
    assert.equal(isManageableSubscriptionStatus('incomplete_expired'), false);
    assert.equal(isManageableSubscriptionStatus('canceled'), false);
  });
});
