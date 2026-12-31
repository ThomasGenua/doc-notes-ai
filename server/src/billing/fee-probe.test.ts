import { it } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleSchema } from './ohip-schedule.js';
import { simulateFees } from './fee-probe.js';

const base = { code: 'A001A', description: 'Assessment', unitCents: 3400 };
const add = {
  code: 'K002A',
  description: 'Premium',
  review: { phrases: ['Prolonged assessment', 'Additional assessment'], withAny: [base.code] },
};
const window = { from: '2025-01-01', through: '2026-12-31', source: 'Local sample', codes: [base, add] };
const active = scheduleSchema.parse([window])[0]!;
const proposed = scheduleSchema.parse([
  {
    ...window,
    codes: [
      base,
      add,
      {
        code: 'B003A',
        description: 'Another fee',
        review: { phrases: ['Additional assessment'] },
        unitCents: 800,
      },
    ],
  },
])[0]!;

it('uses the same base fee and selected phrase for both books including competing suggestions', () => {
  const report = simulateFees(active, proposed, { phrase: 1, code: add.code }, true);
  assert.deepEqual(report.proposed, {
    source: 'Local sample',
    fees: 3,
    configured: 2,
    shared: 1,
    missingRate: 1,
  });
  assert.equal(report.rule?.base, base.code);
  const cases = Object.fromEntries(report.rule!.cases.map((c) => [c.kind, c]));
  assert.deepEqual(cases.performed!.current, [add.code]);
  assert.deepEqual(cases.performed!.proposed, [add.code, 'B003A']);
  for (const key of ['negative', 'planned']) assert.deepEqual(cases[key]!.proposed, []);
  for (const key of ['withoutBase', 'elsewhere', 'alreadySelected']) {
    assert.deepEqual(cases[key]!.proposed, ['B003A']);
    assert.deepEqual(cases[key]!.current, []);
  }
});
it('makes gaps and absent review rules explicit and rejects invented scenario inputs', () => {
  assert.equal(simulateFees(undefined, undefined, { phrase: 0 }, true).rule, null);
  assert.equal(simulateFees(active, undefined, { code: base.code, phrase: 0 }, false).rule, null);
  const removed = simulateFees(active, undefined, { phrase: 0 }, true);
  assert.equal(removed.proposed, null);
  assert.deepEqual(removed.rule!.cases[0]!.current, [add.code]);
  assert.throws(() => simulateFees(active, undefined, { phrase: 2 }, false));
  assert.throws(() => simulateFees(active, undefined, { phrase: 0, base: 'A009A' }, false));
});

it('shows which prior phrases and base services stop matching after a rule change', () => {
  const replacement = { ...base, code: 'A002A' };
  const changed = scheduleSchema.parse([
    {
      ...window,
      codes: [
        base,
        replacement,
        { ...add, review: { phrases: ['Another assessment'], withAny: [replacement.code] } },
      ],
    },
  ])[0]!;
  const old = simulateFees(active, changed, { phrase: 1, base: base.code, code: add.code }, true).rule!;
  assert.deepEqual(old.phrases, ['Another assessment', ...add.review.phrases]);
  assert.deepEqual(old.bases, [replacement.code, base.code]);
  assert.deepEqual(old.cases[0], { kind: 'performed', current: [add.code], proposed: [] });
  const next = simulateFees(active, changed, { phrase: 0, code: add.code }, true).rule!;
  assert.deepEqual(next.cases[0], { kind: 'performed', current: [], proposed: [add.code] });
});
