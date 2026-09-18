import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkoutIsConfigured, planKeyForStripePrice } from './plans.js';

describe('GPTDoc subscription configuration', () => {
  it('requires the secret and the single paid price ID before enabling checkout', () => {
    assert.equal(checkoutIsConfigured('sk_test', 'price_pro'), true);
    assert.equal(checkoutIsConfigured(undefined, 'price_pro'), false);
    assert.equal(checkoutIsConfigured('sk_test', undefined), false);
  });

  it('maps only configured Stripe prices to paid plans', () => {
    assert.equal(planKeyForStripePrice('price_pro', 'price_pro'), 'pro_monthly');
    assert.equal(planKeyForStripePrice('price_unknown', 'price_pro'), 'free');
    assert.equal(planKeyForStripePrice(null, 'price_pro'), 'free');
  });
});
