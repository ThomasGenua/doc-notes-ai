import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkoutIsConfigured, isPaidSubscriptionStatus, planKeyForStripePrice } from './plans.js';

describe('GPTDoc subscription configuration', () => {
  it('requires the secret and both paid price IDs before enabling checkout', () => {
    assert.equal(checkoutIsConfigured('sk_test', 'price_m', 'price_y'), true);
    assert.equal(checkoutIsConfigured(undefined, 'price_m', 'price_y'), false);
    assert.equal(checkoutIsConfigured('sk_test', 'price_m', undefined), false);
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
});
