import { describe, expect, it } from 'vitest';
import { detectDocumentationEdits, applyApprovedLayout } from './documentationPreferences';

describe('local presentation-only observations', () => {
  const prose = 'No chest pain.\nContinue medicine 5 mg twice daily.\nPossible reaction; review tomorrow.';
  const bullets = prose
    .split('\n')
    .map((line) => '- ' + line)
    .join('\n');
  it('recognizes pure bullet/prose edits without returning patient content', () => {
    expect(detectDocumentationEdits(prose, bullets, 'en')).toEqual(['bullets']);
    expect(detectDocumentationEdits(bullets, prose, 'fr')).toEqual(['prose']);
    expect(detectDocumentationEdits(prose, prose)).toEqual([]);
  });
  it('refuses a changed dose, negative, attribution or uncertain finding', () => {
    for (const edited of [
      bullets.replace('5 mg', '10 mg'),
      bullets.replace('No chest pain', 'Chest pain'),
      bullets.replace('Possible reaction', 'Reaction'),
      bullets + '\nPatient Jane Doe',
    ]) {
      expect(detectDocumentationEdits(prose, edited, 'en')).toEqual([]);
    }
  });
  it('accepts exact English vital-name expansions and preserves numbers and units', () => {
    const before = 'BP 120/80 mmHg. HR 72/min. RR 14/min. No dyspnea.';
    const after = 'blood pressure 120/80 mmHg. heart rate 72/min. respiratory rate 14/min. No dyspnea.';
    expect(detectDocumentationEdits(before, after, 'en')).toEqual(['expand-vitals']);
    expect(detectDocumentationEdits(before, after, 'en')).toEqual(['expand-vitals']);
    expect(detectDocumentationEdits(before, after, 'fr')).toEqual([]);
    expect(detectDocumentationEdits(before, after.replace('72/min', '80/min'), 'en')).toEqual([]);
    expect(detectDocumentationEdits('MS noted.', 'multiple sclerosis noted.', 'en')).toEqual([]);
  });
  it('does not learn patient names, diagnoses, arbitrary phrase substitutions or numbering', () => {
    expect(detectDocumentationEdits('Patient Smith has cough.', 'Patient Jones has cough.', 'en')).toEqual(
      [],
    );
    expect(
      detectDocumentationEdits('1. Diabetes\n2. Asthma\n3. Follow up', 'Diabetes\nAsthma\nFollow up', 'en'),
    ).toEqual([]);
    expect(detectDocumentationEdits('The patient has asthma.', 'Asthma.', 'en')).toEqual([]);
  });
  it('recognizes numbered-plan and concise-vitals-line edits when every clinical fact stays identical', () => {
    const beforePlan =
      'ASSESSMENT:\nHypertension.\n\nPLAN:\nContinue ramipril 5 mg daily\nFollow up in 4 weeks';
    const afterPlan =
      'ASSESSMENT:\nHypertension.\n\nPLAN:\n1. Continue ramipril 5 mg daily\n2. Follow up in 4 weeks';
    expect(detectDocumentationEdits(beforePlan, afterPlan, 'en')).toEqual(['numbered-plan']);
    expect(detectDocumentationEdits(beforePlan, afterPlan.replace('5 mg', '10 mg'), 'en')).toEqual([]);

    const splitVitals = 'BP 120/80 mmHg\nHR 72/min\nRR 14/min';
    const oneLineVitals = 'Vitals: BP 120/80 mmHg, HR 72/min, RR 14/min';
    expect(detectDocumentationEdits(splitVitals, oneLineVitals, 'en')).toEqual(['concise-vitals-line']);
    expect(
      detectDocumentationEdits(splitVitals + '\nTake 1,5 mg', oneLineVitals + '\nTake 1 5 mg', 'en'),
    ).toEqual([]);
    expect(
      detectDocumentationEdits(splitVitals.replace('HR', 'Other\nHR'), oneLineVitals + '\nOther', 'en'),
    ).toEqual([]);
  });
});

it('learns only exact section layout changes, preserving units, values and narrative', () => {
  const note = 'Assessment:\nNo changes.\nPlan:\nRecheck in 2 weeks.';
  const upper = note.replace('Assessment:', 'ASSESSMENT:').replace('Plan:', 'PLAN:');
  const spaced = note.replace('\nPlan:', '\n\nPlan:');
  expect(detectDocumentationEdits(note, upper, 'en')).toEqual(['uppercase-headings']);
  expect(detectDocumentationEdits(note, spaced, 'en')).toEqual(['space-sections']);
  expect(detectDocumentationEdits(note, upper.replace('2', '3'), 'en')).toEqual([]);
  expect(detectDocumentationEdits(note, spaced.replace('No ', ''), 'en')).toEqual([]);
});

it('learns combined approved formatting and never learns a changed dose or arbitrary numbering', () => {
  const before = 'Assessment:\nNo wheeze\nPlan:\nContinue X 5 mg\nFollow up tomorrow';
  const after = 'ASSESSMENT:\nNo wheeze\n\nPLAN:\n1. Continue X 5 mg\n2. Follow up tomorrow';
  const rules = detectDocumentationEdits(before, after);
  expect(rules).toEqual(['uppercase-headings', 'space-sections', 'numbered-plan']);
  expect(applyApprovedLayout(before, rules)).toBe(after);
  expect(applyApprovedLayout(after, rules)).toBe(after);
  expect(detectDocumentationEdits(before, after.replace('5 mg', '50 mg'))).toEqual([]);
  expect(
    detectDocumentationEdits(
      before,
      before.replace('Continue', '9. Continue').replace('Follow', '1. Follow'),
    ),
  ).toEqual([]);
});
