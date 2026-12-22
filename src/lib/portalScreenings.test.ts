import { describe, expect, it } from 'vitest';
import {
  GAD7_QUESTIONS, PHQ9_QUESTIONS, reportsSelfHarm, reportsUnsafeHome, screeningResult, SOCIAL_NEEDS_QUESTIONS, type ScreeningRow,
} from './portalScreenings';

const row = (patch: Partial<ScreeningRow>): ScreeningRow => ({
  id: 's1', screening_type: 'PHQ-9', responses: {}, total_score: 0, severity: 'Minimal', completed_at: '2026-12-20T15:00:00Z', notes: null, ...patch,
});

describe('reading back a questionnaire from the portal', () => {
  it('puts each answer under the question the patient was asked', () => {
    const result = screeningResult(row({ responses: { q1: 3, q2: 0, q9: 1 }, total_score: 4, severity: 'Moderately severe', notes: '  Worse at night. ' }));
    expect(result.answers).toHaveLength(PHQ9_QUESTIONS.length);
    expect(result.answers[0]).toEqual({ question: PHQ9_QUESTIONS[0], answer: 'Nearly every day' });
    expect(result.answers[1]!.answer).toBe('Not at all');
    expect(result.answers[2]!.answer).toBeNull();
    expect(result.answers[8]!.answer).toBe('Several days');
    expect(result).toMatchObject({ level: 'moderately_severe', note: 'Worse at night.', selfHarm: true });
  });

  it('flags any answer but "Not at all" about self-harm, and only on the PHQ-9', () => {
    expect([0, 1, 2, 3].map((q9) => reportsSelfHarm({ q9 }))).toEqual([false, true, true, true]);
    for (const unreadable of [null, undefined, [], 'q9', {}, { q9: 'x' }]) expect(reportsSelfHarm(unreadable)).toBe(false);
    expect(screeningResult(row({ screening_type: 'GAD-7', responses: { q9: 3 } })).selfHarm).toBe(false);
  });

  it('reads the anxiety scale and the social needs check-in', () => {
    expect(screeningResult(row({ screening_type: 'GAD-7', responses: { q7: 2 } })).answers).toHaveLength(GAD7_QUESTIONS.length);
    const needs = screeningResult(row({
      screening_type: 'PRAPARE', severity: undefined, risk_level: 'high',
      responses: { interpersonal_safety: false, food_insecurity: true, employment: 'Unable to work' },
    }));
    expect(needs).toMatchObject({ level: 'high', unsafeHome: true, selfHarm: false });
    expect(needs.answers.map((entry) => entry.answer)).toEqual(['Yes', null, null, null, 'No', 'Unable to work']);
    expect(needs.answers).toHaveLength(SOCIAL_NEEDS_QUESTIONS.length);
  });

  it('does not call an unanswered safety question unsafe', () => {
    expect(reportsUnsafeHome({})).toBe(false);
    expect(reportsUnsafeHome({ interpersonal_safety: true })).toBe(false);
    expect(reportsUnsafeHome({ interpersonal_safety: false })).toBe(true);
  });

  it('shows an instrument it does not know as it was stored', () => {
    const result = screeningResult(row({ screening_type: 'AUDIT-C', responses: { drinks: 2 }, severity: 'unheard of' }));
    expect(result).toMatchObject({ name: 'AUDIT-C', level: null });
    expect(result.answers).toEqual([{ question: 'drinks', answer: '2' }]);
  });
});
