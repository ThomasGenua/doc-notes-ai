import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Stripe from 'stripe';
import { checkoutQuote, makePriceReader } from './checkout-prices.js';

const price = (id: string, amount: number) => ({
  id, active: true, type: 'recurring', currency: 'cad', unit_amount: amount, billing_scheme: 'per_unit',
  recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
} as Stripe.Price);
test('requires the exact supported recurring price, including cadence and quantity rules', () => {
  const base = price('monthly', 5295);
  assert.deepEqual(checkoutQuote(base, 'month'), { amount: 52.95, currency: 'cad', interval: 'month' });
  assert.equal(checkoutQuote(base, 'year'), null);
  for (const extra of [{ active: false }, { unit_amount: null }, { currency: 'usd' }, { billing_scheme: 'tiered' },
    { unit_amount_decimal: '5295.125' }, { transform_quantity: {} }, { custom_unit_amount: {} },
    { recurring: { ...base.recurring, interval_count: 3 } }, { recurring: { ...base.recurring, usage_type: 'metered' } }]) {
    assert.equal(checkoutQuote({ ...base, ...extra } as Stripe.Price, 'month'), null);
  }
});
test('coalesces requests, isolates failures, retries, and never reuses a quote for a changed checkout ID', async () => {
  const reads: string[] = [];
  let now = 1;
  let offline = true;
  const read = makePriceReader(async id => {
    reads.push(id);
    if (id === 'clinic' && offline) throw Error('unavailable');
    return price(id, id === 'new' ? 7900 : 5000);
  }, () => now);
  const ids = { pro_monthly: 'old', clinic_monthly: 'clinic' };
  const [first, concurrent] = await Promise.all([read(ids), read(ids)]);
  assert.deepEqual(first, concurrent);
  assert.deepEqual(Object.keys(first), ['pro_monthly']);
  assert.equal(first.pro_monthly?.amount, 50);
  assert.deepEqual(reads.sort(), ['clinic', 'old']);
  offline = false;
  now += 11_000;
  assert.equal((await read(ids)).clinic_monthly?.amount, 50);
  assert.equal((await read({ pro_monthly: 'new' })).pro_monthly?.amount, 79);
  assert.deepEqual(await read({}), {});
});
