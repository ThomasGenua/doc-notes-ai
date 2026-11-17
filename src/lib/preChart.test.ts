import { describe, expect, it } from 'vitest';
import { PATIENT_REPORTED_HEADING } from './intakeNote';
import { answeredFields, preChartNoteText, preChartState, suggestedTemplate } from './preChart';
import { unfilledBlanks } from './smartPhrases';
import { VISIT_TEMPLATES } from './visitTemplates';

const intake = {
  answers: { concerns: 'Cough for a week', timeline: '', medications: 'Ramipril', allergies: '  ', changes: '', questions: 'X-ray?' },
  submittedAt: '2026-11-14T09:00:00.000Z',
  language: 'en',
};

describe('portal pre-charting', () => {
  it('suggests a starter from the booked visit type, follow-up otherwise', () => {
    expect(suggestedTemplate('annual-physical')).toBe('annual');
    expect(suggestedTemplate('annual')).toBe('annual');
    expect(suggestedTemplate('Urgent')).toBe('acute');
    expect(suggestedTemplate('new-patient')).toBe('follow-up');
    expect(suggestedTemplate(null)).toBe('follow-up');
  });

  it('offers only answered fields, in form order', () => {
    expect(answeredFields(intake.answers)).toEqual(['concerns', 'medications', 'questions']);
  });

  it('puts the patient-reported block in Subjective and keeps every starter blank', () => {
    for (const template of VISIT_TEMPLATES) {
      const text = preChartNoteText(template.id, intake, ['concerns', 'medications'])!;
      expect(text.startsWith(`SUBJECTIVE:\n${PATIENT_REPORTED_HEADING}`)).toBe(true);
      expect(text).toContain('- Main concerns: Cough for a week');
      expect(unfilledBlanks(text)).toBe(unfilledBlanks(template.body));
    }
  });

  it('never fills a starter blank with what the patient wrote', () => {
    const text = preChartNoteText('acute', intake, ['concerns'])!;
    expect(text).toContain('Presenting complaint: ***');
    expect(text.match(/Cough for a week/g)).toHaveLength(1);
  });

  it('leaves out unticked answers and gives nothing when no ticked field was answered', () => {
    expect(preChartNoteText('follow-up', intake, ['concerns'])).not.toContain('Ramipril');
    expect(preChartNoteText('follow-up', intake, ['allergies', 'changes'])).toBeNull();
  });

  it('tells a patient correction after pre-charting apart from a current pre-chart', () => {
    expect(preChartState({ noteId: null, noteHash: null, hash: 'h1' })).toBe('ready');
    expect(preChartState({ noteId: 'n1', noteHash: 'h1', hash: 'h1' })).toBe('precharted');
    expect(preChartState({ noteId: 'n1', noteHash: 'h0', hash: 'h1' })).toBe('corrected');
    expect(preChartState({ noteId: 'n1', noteHash: null, hash: 'h1' })).toBe('documented');
  });
});
