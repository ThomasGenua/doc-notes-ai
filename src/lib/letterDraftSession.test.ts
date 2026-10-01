import { describe, expect, it } from 'vitest';
import { nextDraftAttempt, sameChart } from './letterDraftSession';
import { topicLabelsFromNote } from './problemVisit';
import { selectedAgendaTopics } from './visitAgenda';
import { previewTemplateInsertion } from '@/utils/letterMerge';

describe('letter draft retries', () => {
  it('reuses the mutation id until the payload changes', () => {
    const first = nextDraftAttempt(null, 'a', () => 'one');
    expect(nextDraftAttempt(first, 'a', () => 'two').mutationId).toBe('one');
    expect(nextDraftAttempt(first, 'b', () => 'two').mutationId).toBe('two');
  });

  it('does not apply a response to a different chart', () => {
    expect(sameChart('patient-a', 'patient-a')).toBe(true);
    expect(sameChart('patient-a', 'patient-b')).toBe(false);
  });
});

describe('visit agendas', () => {
  it('reads topic labels and not the findings under them', () => {
    const note = 'P1 — Diabetes follow-up — History\nGlucose was 8.\n\nP1 — Diabetes follow-up — Assessment\nUnclear.\n';
    expect(topicLabelsFromNote(note)).toEqual(['Diabetes follow-up']);
    expect(topicLabelsFromNote(note).join(' ')).not.toContain('Glucose');
  });

  it('keeps only the topics the clinician picked', () => {
    expect(selectedAgendaTopics(['Diabetes follow-up', 'Blood pressure review'], ['Blood pressure review'])).toEqual(['Blood pressure review']);
  });
});

describe('template insertion', () => {
  it('leaves a missing value visible and does not invent a finding', () => {
    const preview = previewTemplateInsertion('Hello {{patient.firstName}}. Lungs: {{exam.lungs}}.', null);
    expect(preview.text).toContain('{{patient.firstName}}');
    expect(preview.text).toContain('{{exam.lungs}}');
    expect(preview.missing).toContain('exam.lungs');
    expect(preview.text).not.toMatch(/clear|normal/i);
  });
});
