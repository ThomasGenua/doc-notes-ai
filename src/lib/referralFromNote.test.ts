import { describe, expect, it } from 'vitest';
import { referralFromNote, referralHistoryFromNote } from './referralFromNote';

const SOAP = [
  'Subjective:',
  'Three weeks of exertional tightness.',
  '',
  'Objective:',
  'Pulse 72 and regular.',
  '',
  'Assessment:',
  'Probable stable angina.',
  '',
  'Plan:',
  'Refer to cardiology.',
].join('\n');

const PROBLEM_ORIENTED = [
  'Reason for Visit:',
  'Diabetes review and a sore heel.',
  '',
  'Findings:',
  'HbA1c 7.1. Heel tender.',
  '',
  'Problems and Plans:',
  'Plantar fasciitis. Stretching and a heel cup.',
  '',
  'Follow-up and Safety-netting:',
  'Return if the pain spreads.',
].join('\n');

describe('referralFromNote', () => {
  it('copies the chief complaint and the reported history, not the assessment, findings, or plan', () => {
    const pulled = referralFromNote(
      { chiefComplaint: '  Chest tightness on exertion  ', notes: SOAP },
      { includeAssessment: false },
    );
    expect(pulled).toEqual({
      reason: 'Chest tightness on exertion',
      reported: 'Three weeks of exertional tightness.',
      assessment: '',
    });
    expect(JSON.stringify(pulled)).not.toContain('Probable stable angina.');
    expect(JSON.stringify(pulled)).not.toContain('Pulse 72 and regular.');
    expect(JSON.stringify(pulled)).not.toContain('Refer to cardiology.');
  });

  it('includes the assessment section only when asked, and still leaves the plan out', () => {
    const pulled = referralFromNote({ chiefComplaint: 'Chest tightness', notes: SOAP }, { includeAssessment: true });
    expect(pulled.assessment).toBe('Probable stable angina.');
    expect(pulled.reported).toBe('Three weeks of exertional tightness.');
    expect(JSON.stringify(pulled)).not.toContain('Refer to cardiology.');
    expect(JSON.stringify(pulled)).not.toContain('Pulse 72 and regular.');
  });

  it('reads a problem-oriented note by section role', () => {
    const held = referralFromNote(
      { chiefComplaint: 'Heel pain', notes: PROBLEM_ORIENTED },
      { includeAssessment: false },
    );
    expect(held.reported).toBe('Diabetes review and a sore heel.');
    expect(held.assessment).toBe('');
    expect(JSON.stringify(held)).not.toContain('Return if the pain spreads.');
    expect(JSON.stringify(held)).not.toContain('Heel tender.');

    const included = referralFromNote(
      { chiefComplaint: 'Heel pain', notes: PROBLEM_ORIENTED },
      { includeAssessment: true },
    );
    expect(included.assessment).toBe('Plantar fasciitis. Stretching and a heel cup.');
    expect(JSON.stringify(included)).not.toContain('Return if the pain spreads.');
  });

  it('does not treat an unstructured note as history', () => {
    const pulled = referralFromNote(
      { chiefComplaint: 'Cough', notes: 'One paragraph that includes a plan to refer.' },
      { includeAssessment: true },
    );
    expect(pulled).toEqual({ reason: 'Cough', reported: '', assessment: '' });
  });

  it('joins reported history, an optional assessment heading, and chart history', () => {
    expect(referralHistoryFromNote({
      reported: 'Three weeks of exertional tightness.',
      assessment: '',
      assessmentHeading: 'Assessment from that note',
      chartHistory: 'Hypertension',
    })).toBe('Three weeks of exertional tightness.\n\nHypertension');

    expect(referralHistoryFromNote({
      reported: 'Three weeks of exertional tightness.',
      assessment: 'Probable stable angina.',
      assessmentHeading: 'Assessment from that note',
      chartHistory: 'Hypertension',
    })).toBe([
      'Three weeks of exertional tightness.',
      'Assessment from that note\nProbable stable angina.',
      'Hypertension',
    ].join('\n\n'));
  });
});
