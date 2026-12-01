import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkoutIsConfigured,
  isManageableSubscriptionStatus,
  isPaidSubscriptionStatus,
  planKeyForStripePrice,
} from './plans.js';

describe('GPTDoc subscription configuration', () => {
  it('requires the API key, webhook secret and monthly price, but not the annual price', () => {
    assert.equal(checkoutIsConfigured('sk_test', 'whsec_test', 'price_m', 'price_y'), true);
    assert.equal(checkoutIsConfigured('sk_test', 'whsec_test', 'price_m', undefined), true);
    assert.equal(checkoutIsConfigured(undefined, 'whsec_test', 'price_m', undefined), false);
    assert.equal(checkoutIsConfigured('sk_test', undefined, 'price_m', undefined), false);
    assert.equal(checkoutIsConfigured('sk_test', 'whsec_test', undefined, undefined), false);
  });

  it('maps configured Stripe prices to monthly and yearly plans', () => {
    assert.equal(planKeyForStripePrice('price_m', 'price_m', 'price_y'), 'pro_monthly');
    assert.equal(planKeyForStripePrice('price_y', 'price_m', 'price_y'), 'pro_yearly');
    assert.equal(planKeyForStripePrice('price_unknown', 'price_m', 'price_y'), null);
    assert.equal(planKeyForStripePrice(null, 'price_m', 'price_y'), null);
  });

  it('treats only active as paid access (no trial)', () => {
    assert.equal(isPaidSubscriptionStatus('active'), true);
    assert.equal(isPaidSubscriptionStatus('trialing'), false);
    assert.equal(isPaidSubscriptionStatus('past_due'), false);
  });

  it('does not offer plan management for incomplete or cancelled checkouts', () => {
    assert.equal(isManageableSubscriptionStatus('active'), true);
    assert.equal(isManageableSubscriptionStatus('past_due'), true);
    assert.equal(isManageableSubscriptionStatus('incomplete'), false);
    assert.equal(isManageableSubscriptionStatus('incomplete_expired'), false);
    assert.equal(isManageableSubscriptionStatus('canceled'), false);
  });
});
