import { describe, expect, it } from 'vitest';
import { formatPreviousVisits, previousVisitsFrom, PREVIOUS_VISIT_COUNT } from './previousVisits';

const row = (created_at: string, notes: string | null, sections: unknown = null) => ({ created_at, notes, sections });

describe('earlier signed visits as background', () => {
  it('takes the assessment and plan as the clinician left them, and nothing else', () => {
    const visits = previousVisitsFrom([
      row('2026-10-02T15:00:00Z', 'Subjective: Headaches for a week.\nObjective: BP 152/94.\nAssessment: Hypertension, above target.\nPlan: Ramipril 5 mg daily.\nRecheck in 4 weeks.'),
    ]);
    expect(visits).toEqual([{ date: '2026-10-02', assessment: 'Hypertension, above target.', plan: 'Ramipril 5 mg daily. Recheck in 4 weeks.' }]);
  });

  it('dates a visit by the clinic\'s calendar, not UTC', () => {
    // 01:30 UTC on the 3rd is the evening of the 2nd in Toronto.
    expect(previousVisitsFrom([row('2026-10-03T01:30:00Z', 'Assessment: Sprain.')])[0]!.date).toBe('2026-10-02');
  });

  it('skips a note with no assessment or plan, and goes on to the next', () => {
    const visits = previousVisitsFrom([
      row('2026-10-02T15:00:00Z', 'Phone call. No answer.'),
      row('2026-09-01T15:00:00Z', null),
      row('not a date', 'Assessment: Ignored.'),
      row('2026-08-01T15:00:00Z', 'Plan: Physiotherapy.'),
    ]);
    expect(visits).toEqual([{ date: '2026-08-01', assessment: '', plan: 'Physiotherapy.' }]);
  });

  it('stops at the number it offers, newest first, and bounds each part', () => {
    const many = ['2026-10-05', '2026-09-05', '2026-08-05', '2026-07-05'].map((day) => row(`${day}T15:00:00Z`, `Assessment: ${'a'.repeat(3_000)}`));
    const visits = previousVisitsFrom(many);
    expect(visits.map((v) => v.date)).toEqual(['2026-10-05', '2026-09-05']);
    expect(visits.length).toBe(PREVIOUS_VISIT_COUNT);
    expect(visits[0]!.assessment.length).toBe(1_200);
  });

  it('reads a custom template by the roles its headings were given', () => {
    const sections = [{ heading: 'Impression', role: 'assessment' }, { heading: 'What we will do', role: 'plan' }];
    const visits = previousVisitsFrom([row('2026-10-02T15:00:00Z', 'Impression: Tension headache.\nWhat we will do: Ibuprofen as needed.', sections)]);
    expect(visits).toEqual([{ date: '2026-10-02', assessment: 'Tension headache.', plan: 'Ibuprofen as needed.' }]);
  });

  it('gives the grounding check the same facts, labelled as earlier visits', () => {
    expect(formatPreviousVisits([
      { date: '2026-10-02', assessment: 'Hypertension.', plan: 'Ramipril 5 mg daily.' },
      { date: '2026-09-01', assessment: '', plan: 'Start ramipril 2.5 mg.' },
    ])).toBe('Previous visit 2026-10-02:\nAssessment: Hypertension.\nPlan: Ramipril 5 mg daily.\nPrevious visit 2026-09-01:\nPlan: Start ramipril 2.5 mg.');
    expect(formatPreviousVisits([])).toBe('');
  });
});
