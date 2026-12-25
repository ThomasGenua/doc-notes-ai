import { describe, expect, it } from 'vitest';
import { analyzePatientReadability } from './patientReadability';

describe('analyzePatientReadability', () => {
  it('flags clinical jargon and Latin Rx abbreviations in dense patient summaries', () => {
    const dense =
      'Follow up for uncontrolled hypertension and peripheral edema. Take furosemide 20 mg PO BID and acetaminophen PRN. Return immediately if dyspnea or syncope develops.';
    const report = analyzePatientReadability(dense);
    expect(report.level).toBe('dense');
    expect(report.gradeLevel).not.toBeNull();
    expect(report.jargonHits.map((h) => h.term)).toEqual(
      expect.arrayContaining(['hypertension', 'edema', 'PO', 'BID', 'PRN', 'dyspnea', 'syncope']),
    );
  });

  it('recognizes clear plain-language patient instructions', () => {
    const plain =
      'Take one pill by mouth every morning with food. Drink water and rest today. Call our clinic if your pain gets worse or you get a fever.';
    const report = analyzePatientReadability(plain);
    expect(report.level).toBe('plain');
    expect(report.jargonHits).toEqual([]);
    expect(report.gradeLevel).toBeLessThanOrEqual(8);
  });
});
