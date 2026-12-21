import { describe, expect, it } from 'vitest';
import { checkChanges, compareRevisionNumbers, revisionSignals } from './noteRefineNumbers';

describe('compareRevisionNumbers', () => {
  it('flags dropped medication doses and unverified newly introduced numbers', () => {
    const before = 'Vitals: BP 138/84 mmHg. Plan: Continue ramipril 5 mg daily and repeat K+ in 14 days.';
    const after = 'Vitals: BP 138/84 mmHg. Plan: Start ramipril 10 mg daily and repeat K+ in 30 days.';
    const transcript = 'Clinician: Keep your ramipril at 5 mg daily and recheck labs in 14 days.';

    const result = compareRevisionNumbers(before, after, transcript);
    expect(result.dropped).toEqual(['5 mg', '14 days']);
    expect(result.addedUnverified).toEqual(['10 mg', '30 days']);
  });

  it('permits numbers that come directly from the transcript and tolerates unit spacing', () => {
    const before = 'Plan: Naproxen 500mg BID.';
    const after = 'Vitals: HR 76 bpm. Plan: Naproxen 500 mg BID for 5 days.';
    const transcript = 'Clinician: Pulse is 76 bpm. Take naproxen 500 mg twice daily for 5 days.';

    const result = compareRevisionNumbers(before, after, transcript);
    expect(result.dropped).toEqual([]);
    expect(result.addedUnverified).toEqual([]);
  });

  it('ignores isolated single-digit list markers and four-digit calendar years', () => {
    const before = 'Plan:\n1. Rest\n2. Follow up in 2026.';
    const after = 'Plan:\n- Rest\n- Follow up in 2027.';

    const result = compareRevisionNumbers(before, after);
    expect(result.dropped).toEqual([]);
    expect(result.addedUnverified).toEqual([]);
  });
});

it.each([
  ['10 mg', '10 mcg'],
  ['5 mg', '15 mg'],
  ['5 mg', '0.5 mg'],
  ['5 mg', '5'],
  ['2 mL', '2 L'],
  ['5%', '5 mg'],
])('does not match %s to %s', (a, b) => {
  expect(compareRevisionNumbers('Medicine ' + a, 'Medicine ' + b).dropped).toEqual([a]);
});
it('counts individual occurrences and binds doses to the nearby label', () => {
  expect(compareRevisionNumbers('A 5 mg and B 20 mg', 'A 20 mg and B 5 mg')).toEqual({
    dropped: ['5 mg', '20 mg'],
    addedUnverified: ['20 mg', '5 mg'],
  });
  expect(compareRevisionNumbers('A 5 mg\nB 5 mg', 'A 5 mg').dropped).toEqual(['5 mg']);
  expect(compareRevisionNumbers('A 5 mg\nB 20 mg', 'B 20mg\nA 5mg').dropped).toEqual([]);
  expect(compareRevisionNumbers('A 5 mg', 'A 20 mg', 'B 20 mg').addedUnverified).toEqual(['20 mg']);
});

it('counts each source occurrence only once and treats body weights as measurements', () => {
  const extra = 'X 5 mg. X 5 mg.';
  expect(compareRevisionNumbers('X 5 mg', extra, 'X 5 mg').addedUnverified).toEqual(['5 mg']);
  expect(compareRevisionNumbers('X 5 mg', extra, extra).addedUnverified).toEqual([]);
  expect(compareRevisionNumbers('Weight 50 kg', 'Mass 50 kg').dropped).toEqual([]);
  expect(compareRevisionNumbers('Medicine 0.5g', 'Medicine .5mg').dropped).toEqual(['0.5g']);
});

it('surfaces source conflicts already present before a revision without choosing a corrected dose', () => {
  const draft = 'Reports chest pain. Right hip pain. Ramipril 50 mg.';
  const original = 'Patient: No chest pain. Left hip pain. Ramipril 5 mg.';
  expect(checkChanges(draft, draft, original)?.source.map((s) => s.kind)).toEqual([
    'negation',
    'side',
    'dose',
  ]);
  expect(checkChanges(draft, draft, draft)).toBeNull();
  expect(checkChanges('X 5 mg', 'X 5 mg', 'X 2 mg. X 5 mg.')).toBeNull();
  expect(checkChanges('X 5 mg', 'X 5 mg', 'Y 20 mg.')).toBeNull();
});

it('shows verbatim negation, laterality and contradictory findings', () => {
  expect(
    revisionSignals('No chest pain. Left hip pain.', 'Reports chest pain. Right hip pain.').map(
      (s) => s.kind,
    ),
  ).toEqual(['negation', 'side']);
  expect(revisionSignals('', 'Denies nausea. Reports nausea.')).toEqual([
    { kind: 'conflict', from: 'Denies nausea', to: 'Reports nausea' },
  ]);
  expect(revisionSignals('A 5 mg and B 20 mg', 'A 20 mg and B 5 mg').map((s) => s.kind)).toEqual([
    'dose',
    'dose',
  ]);
});
