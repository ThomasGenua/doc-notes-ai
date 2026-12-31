import { describe, expect, it } from 'vitest';
import { reviewDirections } from './medicationDirections';

describe('local medication direction review', () => {
  const compare = (baseline: string, draft: string) => reviewDirections({ baseline, draft });
  it.each([
    ['Continue ramipril 5 mg daily', 'Hold ramipril 5 mg daily', 'action'],
    ['Stop ramipril 5 mg daily', 'Do not stop ramipril 5 mg daily', 'action'],
    ['Ramipril 5 mg once daily', 'Ramipril 5 mg weekly', 'frequency'],
    ['Drug 5 mg twice weekly', 'Drug 5 mg weekly', 'frequency'],
    ['Drug 5 mg once daily', 'Drug 5 mg qod', 'frequency'],
    ['Drug 5 mg q6h PRN', 'Drug 5 mg q8h PRN', 'frequency'],
    ['Drug 5 mg twice daily', 'Drug 5 mg', 'frequency'],
    ['Drug 5 mg IV daily', 'Drug 5 mg PO daily', 'route'],
    ['Drug 5 mg q6h PRN', 'Drug 5 mg q6h', 'prn'],
    ['Drug 10 mg with food', 'Drug 10 mg before meals', 'timing'],
    ['Drug 10 mg 8 am', 'Drug 10 mg 8 pm', 'timing'],
    ['Drug 10 mg at bedtime', 'Drug 10 mg each morning', 'timing'],
    ['Drug 10 mg BID for 7 days', 'Drug 10 mg BID for 10 days', 'duration'],
    ['Drug 5 mg', 'Drug 5 mcg', 'dose'],
    ['Drug 5 mg/mL', 'Drug 5 mg', 'dose'],
    ['Drug 5 mg/kg', 'Drug 5 mg', 'dose'],
    ['Drug 0.5 mg', 'Drug 5 mg', 'dose'],
    ['Cesser ramipril 2,5 mg par jour', 'Continuer ramipril 2,5 mg par jour', 'action'],
    ['Médicament 2,5 mg une fois par semaine', 'Médicament 2,5 mg une fois par jour', 'frequency'],
    ['Médicament 2,5 mg au besoin', 'Médicament 2,5 mg', 'prn'],
  ])('flags %s compared to %s', (before, after, kind) => {
    const rows = compare(before, after);
    expect(rows).toHaveLength(1);
    expect(rows[0].changes).toContain(kind);
    expect(rows[0].passages.draft[0].text).toBe(after);
  });

  it('keeps neighbouring directions separate and locates exact draft text, including repeated labels', () => {
    const source = 'Clinician: Hold Alpha 2.5 mg PO daily and Beta 20 mg weekly. Follow up in 7 days.';
    const draft = '📋 Plan:\nStart Alpha 2.5 mg PO daily and Beta 20 mg BID.\nBeta 20 mg weekly.';
    const [a, b] = reviewDirections({ source, draft });
    expect(a.changes).toEqual(['action']);
    expect(a.passages.source[0].text).toBe('Hold Alpha 2.5 mg PO daily');
    expect(b.changes).toEqual(['multiple', 'frequency']);
    expect(b.passages.draft.map((p) => draft.slice(p.start, p.end))).toEqual([
      'Beta 20 mg BID',
      'Beta 20 mg weekly',
    ]);
  });
  it('handles punctuation, list order, spacing and common wording for the same schedule', () => {
    expect(
      compare(
        '1. Alpha 2.5 mg by mouth twice daily.\nBeta 20 µg as needed.',
        'Beta 20 mcg PRN. Alpha 2,5mg p.o. b.i.d.',
      ),
    ).toEqual([]);
    expect(compare('Test 10 mg IV every 6 hours', 'Test 10mg i.v. q6h')).toEqual([]);
    expect(compare('Drug XR 5 mg daily. Review in 2 weeks.', 'Drug XR 5 mg once daily.')).toEqual([]);
  });
  it('reports additions, omissions and repeated doses without silently pairing different medicines', () => {
    const rows = compare('Alpha 1 mg daily. Beta 2 mg.', 'Gamma 1 mg daily. Beta 2 mg. Beta 2 mg.');
    expect(rows.map((r) => [r.name, r.changes])).toEqual([
      ['Gamma', ['added']],
      ['Beta', ['count']],
      ['Alpha', ['missing']],
    ]);
    expect(rows[2].passages.draft).toHaveLength(0);
    expect(compare('Drug XR 5 mg', 'Drug 5 mg')).toHaveLength(2);
  });
  it('shows all recorded alternatives when the draft matches only one', () => {
    const rows = reviewDirections({
      draft: 'Alpha 10 mg daily',
      source: 'Alpha 10 mg weekly, then Alpha 10 mg daily',
      finding: 'Alpha 10 mg every other day',
    });
    expect(rows[0].changes).toContain('multiple');
    expect(rows[0].passages.source.map((r) => r.text)).toEqual(['Alpha 10 mg weekly', 'Alpha 10 mg daily']);
    expect(rows[0].passages.finding[0].text).toBe('Alpha 10 mg every other day');
  });
  it('detects a discrepancy already in a first draft, even without a prior edit', () => {
    const draft = 'Alpha 2 mg every day';
    expect(reviewDirections({ draft, baseline: draft, source: 'Alpha 2 mg weekly' })[0].changes).toEqual([
      'frequency',
    ]);
    expect(reviewDirections({ draft: 'Plan updated', finding: 'Alpha 2 mg weekly' })[0].changes).toEqual([
      'missing',
    ]);
  });
  it('avoids broad inference from bare numbers, weights, laboratory units or names without a dose', () => {
    expect(
      compare(
        'Weight 55 kg. Glucose 65 mg/dL. BP 120/70. Dose 5 mg. Sodium 4 g.',
        'Weight 50 kg. Take 5 mg. Repeat review weekly.',
      ),
    ).toEqual([]);
    expect(reviewDirections({ draft: 'Alpha 10 mg daily' })).toEqual([]);
    expect(reviewDirections({ draft: 'Beta 10 mg daily and Beta 10 mg weekly' })[0].changes).toEqual([
      'multiple',
    ]);
  });
});
