import assert from 'node:assert/strict';
import { it } from 'node:test';
import { receiptAction } from './partner-receipt.js';

it('preserves the latest balance on exact retries and blocks conflicting or unknown old receipts', () => {
  const current = { stage: 'paid', revision: 3 };
  const earlier = { stage: 'adjusted', revision: 1 };
  assert.equal(receiptAction(current, earlier, 'a', 'a'), 'replay');
  assert.equal(receiptAction(current, current, 'b', 'b'), 'replay');
  assert.throws(() => receiptAction(current, earlier, 'a', 'c'), { status: 409 });
  assert.throws(() => receiptAction(current, earlier, undefined, 'a'), { status: 409 });
  assert.throws(() => receiptAction(current, current, undefined, 'b'), { status: 409 });
  assert.equal(receiptAction(current, { ...earlier, revision: 4 }, undefined, 'd'), 'record');
});

it('allows corrections and invoice payments while refusing regressions and reopened requests', () => {
  for (const [from, to] of [
    ['submitted', 'received'],
    ['paid', 'submitted'],
    ['adjusted', 'rejected'],
    ['rejected', 'paid'],
    ['excluded', 'invoiced'],
  ] as const) {
    assert.throws(
      () => receiptAction({ stage: from, revision: 1 }, { stage: to, revision: 2 }, undefined, 'a'),
      { status: 409 },
    );
  }
  for (const [from, to] of [
    ['prepared', 'submitted'],
    ['submitted', 'adjusted'],
    ['adjusted', 'paid'],
    ['invoiced', 'invoiced'],
    ['invoiced', 'paid'],
    ['prepared', 'eligible'],
  ] as const) {
    assert.equal(
      receiptAction({ stage: from, revision: 1 }, { stage: to, revision: 2 }, undefined, 'a'),
      'record',
    );
  }
});
