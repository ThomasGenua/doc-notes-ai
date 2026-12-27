import { describe, it, expect } from 'vitest';
import {
  advance,
  BILLING_EXERCISES,
  billingPilot,
  decisions,
  money,
  saveObservation,
  startVisit,
  summarizeBillingPilot,
  type Action,
  type CaseId,
  type Observation,
} from './model';

const revision = 'a'.repeat(40);
const services = [
  { code: 'X901A', amount: 5000, units: 1, diagnosis: '000' },
  { code: 'X902A', amount: 1200, units: 1, diagnosis: '000' },
];
// Browser tests exercise the signed fixture build. Unit tests need no API packages.
function sample(id: CaseId) {
  const { first, current } = BILLING_EXERCISES.find((row) => row.id === id)!;
  const duplicate = id === 'duplicate-and-conflict';
  return {
    id,
    day: '2026-01-10',
    receipts: [
      { revision: 1, reference: 'first', paidCents: first, services: [] },
      {
        revision: duplicate || id === 'replacement' ? 1 : 2,
        reference: 'second',
        paidCents: duplicate ? 6200 : current,
        services: [],
      },
    ],
  };
}
const run = (id: CaseId, ...actions: Action[]) =>
  actions.reduce((visit, action) => advance(visit, action, id, services), startVisit());
const approval: Action[] = ['correct', 'sign', ...services.map(({ code }) => ({ toggle: code })), 'approve'];

describe('synthetic handoff', () => {
  it('requires a corrected draft and both explicitly chosen services on each new visit', () => {
    const id = 'mixed-correction';
    expect(run(id, 'sign', 'approve', 'resolve')).toEqual(startVisit());
    expect(run(id, 'correct', 'undo', 'sign')).toEqual(startVisit());
    expect(run(id, 'correct', 'sign', 'approve').selected).toEqual([]);
    expect(run(id, 'correct', 'sign', { toggle: 'X901A' }, { toggle: 'unknown' }, 'approve').phase).toBe(
      'services',
    );
    expect(run(id, ...approval.slice(0, -1), { toggle: 'X901A' }, 'approve').phase).toBe('services');
    expect(run(id, ...approval, 'resolve', 'reset')).toEqual(startVisit());
  });

  it.each<[CaseId, string, string, number]>([
    ['mixed-correction', '$50.00', '$62.00', 2],
    ['replacement', '$0.00', '$62.00', 2],
    ['reduction', '$62.00', '$50.00', 2],
    ['duplicate-and-conflict', '$50.00', '$50.00', 1],
  ])('shows the first and current CAD amounts for %s', (id, first, current, count) => {
    const exercise = sample(id);
    expect(decisions(exercise, startVisit())).toEqual([]);
    const original = decisions(exercise, run(id, ...approval));
    expect(original).toHaveLength(1);
    expect(money(original[0].paidCents)).toBe(first);
    const finished = run(id, ...approval, 'resolve', 'conflict', 'resolve');
    expect(finished.phase).toBe('done');
    const history = decisions(exercise, finished);
    expect(history).toHaveLength(count);
    expect(money(history[0].paidCents)).toBe(first);
    expect(money(history.at(-1)!.paidCents)).toBe(current);
  });

  it('does not count the replay or conflicting revision', () => {
    const id = 'duplicate-and-conflict';
    const replay = run(id, ...approval, 'resolve', 'resolve');
    expect(replay.phase).toBe('replay');
    const exercise = sample(id);
    expect(decisions(exercise, replay)).toEqual([exercise.receipts[0]]);
  });
});

describe('local pilot measurements', () => {
  const blank = billingPilot(revision);
  const observed: Observation = {
    outcome: 'OBSERVED',
    entrySeconds: 37,
    reconciliationSeconds: 12,
    retypedFields: 2,
    firstPaidCents: 5000,
    currentPaidCents: 6200,
    decisions: 2,
  };
  const id = 'mixed-correction';
  const single = saveObservation(blank, id, 'usual', observed);
  const pair = saveObservation(single, id, 'handoff', {
    ...observed,
    entrySeconds: 12,
    reconciliationSeconds: 14,
    retypedFields: 0,
  });
  it('counts only observed pairs and never upgrades a rehearsal to a sandbox result', () => {
    expect(blank.environment).toBe('NOT_RUN');
    expect(summarizeBillingPilot(single, revision).usualMinusHandoff).toBeNull();
    expect(summarizeBillingPilot(pair, revision)).toMatchObject({
      matchedPairs: 1,
      environment: 'LOCAL_REHEARSAL',
      usualMinusHandoff: { entrySeconds: 25, reconciliationSeconds: -2, retypedFields: 2 },
    });
    expect(saveObservation(single, id, 'usual', blank.exercises[0].usual).environment).toBe('NOT_RUN');
  });
  it('stops comparisons on a mismatch or safety incident and rejects bad inputs', () => {
    for (const row of [
      { ...observed, currentPaidCents: 6201 },
      { ...blank.exercises[0].usual, outcome: 'WRONG_VISIT' as const },
    ]) {
      const sheet = saveObservation(pair, 'reduction', 'usual', row);
      expect(summarizeBillingPilot(sheet, revision)).toMatchObject({ stop: true, usualMinusHandoff: null });
    }
    for (const row of [
      { ...observed, entrySeconds: 0, reconciliationSeconds: 0 },
      { ...observed, entrySeconds: -1 },
      { ...observed, decisions: null },
    ]) {
      expect(() => saveObservation(pair, id, 'usual', row)).toThrow();
    }
  });
});
