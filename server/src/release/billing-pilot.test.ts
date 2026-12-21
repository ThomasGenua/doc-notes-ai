import assert from 'node:assert/strict';
import { it } from 'node:test';
import { billingPilot, summarizeBillingPilot } from './billing-pilot.js';

const candidate = 'a'.repeat(40);
function recorded() {
  const pilot = billingPilot(candidate);
  pilot.environment = 'PARTNER_SANDBOX';
  const ledger = [
    [5000, 6200, 2],
    [0, 6200, 2],
    [6200, 5000, 2],
    [5000, 5000, 1],
  ] as const;
  for (const [i, row] of pilot.exercises.entries()) {
    const [firstPaidCents, currentPaidCents, decisions] = ledger[i]!;
    row.usual = {
      outcome: 'OBSERVED',
      entrySeconds: 24,
      reconciliationSeconds: 17,
      retypedFields: 4,
      firstPaidCents,
      currentPaidCents,
      decisions,
    };
    row.handoff = { ...row.usual, entrySeconds: 12, reconciliationSeconds: 21, retypedFields: 1 };
  }
  return pilot;
}

it('keeps all observations unperformed by default and separates local practice from sandbox results', () => {
  const blank = billingPilot(candidate);
  const report = summarizeBillingPilot(blank, candidate);
  assert.equal(report.environment, 'NOT_RUN');
  assert.equal(report.unresolved.length, 8);
  assert.equal(report.matchedPairs, 0);
  assert.equal(report.usualMinusHandoff, null);
  const local = recorded();
  local.environment = 'LOCAL_REHEARSAL';
  assert.equal(summarizeBillingPilot(local, candidate).environment, 'LOCAL_REHEARSAL');
});

it('counts only matching pairs, retaining slower reconciliation and blocked work', () => {
  const pilot = recorded();
  assert.deepEqual(summarizeBillingPilot(pilot, candidate).usualMinusHandoff, {
    entrySeconds: 48,
    reconciliationSeconds: -16,
    retypedFields: 12,
  });
  pilot.exercises[0]!.usual = { ...billingPilot(candidate).exercises[0]!.usual, outcome: 'BLOCKED' };
  const report = summarizeBillingPilot(pilot, candidate);
  assert.equal(report.plannedPairs, 4);
  assert.equal(report.matchedPairs, 3);
  assert.deepEqual(report.unresolved, [{ id: 'mixed-correction', workflow: 'usual', reason: 'BLOCKED' }]);
  assert.deepEqual(report.usualMinusHandoff, {
    entrySeconds: 36,
    reconciliationSeconds: -12,
    retypedFields: 9,
  });
});

it('stops and withholds savings for wrong visits, duplicate claims, invalid receipts and ledger mistakes', () => {
  for (const outcome of ['WRONG_VISIT', 'DUPLICATE_CLAIM', 'INVALID_RECEIPT_ACCEPTED'] as const) {
    const pilot = recorded();
    pilot.exercises[0]!.handoff = { ...billingPilot(candidate).exercises[0]!.handoff, outcome };
    const report = summarizeBillingPilot(pilot, candidate);
    assert.equal(report.stop, true);
    assert.equal(report.usualMinusHandoff, null);
    assert.equal(report.unresolved[0]?.reason, outcome);
  }
  for (const error of [{ firstPaidCents: 6200 }, { currentPaidCents: 11200 }, { decisions: 3 }]) {
    const pilot = recorded();
    Object.assign(pilot.exercises[0]!.handoff, error);
    const report = summarizeBillingPilot(pilot, candidate);
    assert.equal(report.stop, true);
    assert.equal(report.usualMinusHandoff, null);
    assert.equal(report.unresolved[0]?.reason, 'LEDGER_MISMATCH');
  }
});

it('rejects changed candidates, extra fields, copied rows and measurements with invalid states', () => {
  const pilot = recorded();
  assert.throws(() => summarizeBillingPilot(pilot, 'b'.repeat(40)));
  assert.throws(() => summarizeBillingPilot({ ...pilot, environment: 'NOT_RUN' }, candidate));
  assert.throws(() =>
    summarizeBillingPilot({ ...pilot, exercises: pilot.exercises.toReversed() }, candidate),
  );
  for (const change of [
    { name: 'extra' },
    { outcome: 'NOT_RUN' },
    { entrySeconds: null },
    { entrySeconds: 0, reconciliationSeconds: 0 },
    { retypedFields: 1.5 },
  ]) {
    const changed = recorded();
    Object.assign(changed.exercises[0]!.usual, change);
    assert.throws(() => summarizeBillingPilot(changed, candidate));
  }
});
