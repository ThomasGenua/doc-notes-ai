import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forecast } from './ohip-forecast.js';

test('uses complete 30-day observation windows with the same delay and never projects overpayments', () => {
  const waiting = { age: 12, delay: null, billed: 6300, paid: 0 };
  const history = Array.from({ length: 10 }, (_, i) => ({
    age: 45 + i,
    delay: i < 5 ? 42 : 43,
    billed: 100,
    paid: 120,
  }));
  const rows = forecast([
    waiting,
    ...history,
    { age: 44, delay: 12, billed: 200, paid: 200 },
    { age: 41, delay: 40, billed: 100, paid: 100 },
  ]);
  assert.deepEqual(rows, [{ from: 12, balance: 6300, samples: 10, estimate: 3150, range: [0, 6300] }]);
  assert.equal(forecast([waiting, ...history.slice(0, 9)])[0]?.estimate, null);
  assert.deepEqual(forecast(history), []);
});
