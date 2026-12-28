import { describe, it, expect } from 'vitest';
import { courseEntries, prescriptionChanges } from './visitCourse';
import { practiceValue, timeReturn } from './practiceValue';
import { evidenceDifferences } from './evidenceDifferences';
import { findCue, specialtySteps } from './specialtyReview';
import type { LiteratureSource } from './literatureReview';
import type { ClinicMetric } from './api/database.types';

describe('chart review without inference', () => {
  it('compares adjacent visits, preserves original text and searches the entire history', () => {
    const visits = ['Cough better. No fever.', 'Cough persists. No fever.', 'Cough persists.'].map(
      (body, i) => ({
        id: String(i),
        at: '2026-01-0' + (3 - i),
        label: '',
        body,
      }),
    );
    const [latest, prior] = courseEntries(visits, ' COUGH ');
    expect(latest.added).toEqual(['Cough better.']);
    expect(latest.absent).toEqual(['Cough persists.']);
    expect(prior.added).toEqual([]);
    expect(latest.body).toBe(visits[0].body);
    expect(courseEntries(visits, 'No fever')[1].added).toEqual(['No fever.']);
  });
  it('compares same-name prescription records without treating a missing order as discontinuation', () => {
    const rows = ['X', 'Y', 'x', 'X'].map((name, i) => ({
      name,
      id: String(i),
      at: '2026-02-0' + (5 - i),
      dosage: i < 2 ? '15 mg' : '5 mg',
      frequency: 'daily',
      status: 'active',
    }));
    expect(prescriptionChanges(rows)).toEqual([{ newer: rows[0], earlier: rows[2] }]);
  });
  it('navigates exact specialty matches without treating a negative as a finding', () => {
    expect(Object.keys(specialtySteps).sort()).toEqual([
      'cardio',
      'child',
      'dermatology',
      'emergency',
      'endocrine',
      'family',
      'procedure',
      'psych',
    ]);
    const text = 'No chest pain. No dyspnea.';
    const hit = findCue(text, 'function')!;
    expect(text.slice(hit.start, hit.end)).toBe('chest pain');
    expect(findCue(text, 'function', hit.end)?.excerpt).toBe(text);
    expect(findCue(text, 'growth')).toBeNull();
  });
});

const source = (pmid: string, abstract: string): LiteratureSource => ({
  pmid,
  abstract,
  title: 'Test ' + pmid,
  authors: [],
  date: '2026',
  hash: pmid,
  notices: [],
  publicationTypes: [],
  journal: 'Test',
  url: '',
  pmcid: null,
  openAccessExcerpt: null,
  evidenceTier: 'randomized_trial',
});
describe('public evidence wording', () => {
  const low = source('1', 'Mortality decreased. Bleeding increased.');
  const high = source('2', 'Mortality was higher.');
  it('shows exact wording only for the same topic and independent unflagged sources', () => {
    expect(evidenceDifferences([low, high], [], 'mortality').map((s) => s.quote)).toEqual([
      'Mortality decreased.',
      high.abstract,
    ]);
    expect(evidenceDifferences([low, high], [], 'bleeding')).toEqual([]);
    expect(evidenceDifferences([low, { ...high, notices: ['withdrawn'] }], [], 'mortality')).toEqual([]);
    expect(evidenceDifferences([source('1', low.abstract + ' ' + high.abstract)], [], 'mortality')).toEqual(
      [],
    );
  });
  it('does not treat an inconclusive result as an increase or decrease', () => {
    const neutral = source('3', 'Mortality did not increase.');
    expect(evidenceDifferences([neutral, high], [], 'mortality')[0].direction).toBe('unclear');
    expect(
      evidenceDifferences([neutral, source('4', 'No significant mortality difference.')], [], 'mortality'),
    ).toEqual([]);
  });
  it('does not match partial terms or treat an inability to recommend as support', () => {
    expect(evidenceDifferences([low, high], [], 'mort')).toEqual([]);
    expect(evidenceDifferences([low, high], [], 'mor.*')).toEqual([]);
    expect(
      evidenceDifferences(
        [source('1', 'We cannot recommend screening.'), source('2', 'We recommend against screening.')],
        [],
        'screening',
      ),
    ).toEqual([]);
  });
  it('requires complete regional references and compares recommendations separately', () => {
    const template = {
      date: '2025-01-01',
      title: 'Synthetic',
      jurisdiction: 'ON',
      quote: 'We recommend screening.',
    };
    const other = { ...template, jurisdiction: 'BC', quote: 'Screening is not recommended.' };
    expect(evidenceDifferences([], [template, other], 'screening').map((s) => s.direction)).toEqual([
      'for',
      'against',
    ]);
    expect(evidenceDifferences([], [template, { ...other, date: '' }], 'screening')).toEqual([]);
  });
});

describe('practice value estimates', () => {
  const row: ClinicMetric = {
    name: 'A',
    mine: true,
    sharing: false,
    signed: 15,
    assisted: 6,
    outstanding: 2,
    saved: null,
    samples: 0,
    recovered: null,
  };
  it('keeps missing baselines unknown and measured zeros intact', () => {
    expect(practiceValue([row])).toMatchObject({ minutes: '', review: '', unbilled: null });
    expect(practiceValue([{ ...row, measured: 1, reviewedMinutes: 0, saved: 0, samples: 1 }])).toMatchObject({
      minutes: '0.0',
      review: '0.0',
    });
    expect(timeReturn('', '100', '25')).toBeNull();
    expect(timeReturn('10', '100', '0')).toBeNull();
    expect(timeReturn('10', '-100', '25')).toBeNull();
  });
  it('reports negative returns honestly without treating receipts or unbilled visits as time value', () => {
    const total = practiceValue([
      { ...row, saved: 30, samples: 2, recovered: '1200', localRecovery: '300', unbilled: 5 },
    ]);
    expect(total).toMatchObject({ minutes: '30.0', recovered: 1500, unbilled: 5 });
    expect(timeReturn(total.minutes, '100', '100')).toEqual({ netCents: -5000, percent: '-50.0' });
    expect(timeReturn('-30', '100', '100')?.percent).toBe('-150.0');
  });
});
