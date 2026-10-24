import { describe, expect, it } from 'vitest';
import { detectDocumentationEdits } from './documentationPreferences';

describe('local presentation-only observations', () => {
  const prose = 'No chest pain.\nContinue medicine 5 mg twice daily.\nPossible reaction; review tomorrow.';
  const bullets = prose.split('\n').map(line => '- ' + line).join('\n');
  it('recognizes pure bullet/prose edits without returning patient content', () => {
    expect(detectDocumentationEdits(prose, bullets, 'en')).toEqual(['bullets']);
    expect(detectDocumentationEdits(bullets, prose, 'fr')).toEqual(['prose']);
    expect(detectDocumentationEdits(prose, prose)).toEqual([]);
  });
  it('refuses a changed dose, negative, attribution or uncertain finding', () => {
    for (const edited of [bullets.replace('5 mg', '10 mg'), bullets.replace('No chest pain', 'Chest pain'), bullets.replace('Possible reaction', 'Reaction'), bullets + '\nPatient Jane Doe']) {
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
    expect(detectDocumentationEdits('Patient Smith has cough.', 'Patient Jones has cough.', 'en')).toEqual([]);
    expect(detectDocumentationEdits('1. Diabetes\n2. Asthma\n3. Follow up', 'Diabetes\nAsthma\nFollow up', 'en')).toEqual([]);
    expect(detectDocumentationEdits('The patient has asthma.', 'Asthma.', 'en')).toEqual([]);
  });
});
