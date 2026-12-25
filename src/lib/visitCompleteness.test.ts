import { describe, expect, it } from 'vitest';
import { auditVisitCompleteness } from './visitCompleteness';

describe('auditVisitCompleteness', () => {
  it('flags blanks, unspecified paired anatomy laterality, omitted transcript numbers, and missing follow-up', () => {
    const note = [
      'History: Swelling of the knee for 3 days.',
      'Objective: Mild effusion. Next date: ***.',
      'Plan: Start naproxen 500 mg BID.',
    ].join('\n');
    const transcript = 'Clinician: BP today is 146/92 mmHg. Take naproxen 500 mg twice daily for 7 days.';

    const audit = auditVisitCompleteness(note, transcript);
    expect(audit.blanksCount).toBe(1);
    expect(audit.lateralityWarnings).toHaveLength(1);
    expect(audit.lateralityWarnings[0]!.structure).toBe('knee');
    expect(audit.transcriptNumbersOmitted).toEqual(['146/92 mmHg', '7 days']);
    expect(audit.missingFollowUpNotice).toBe(true);
  });

  it('passes cleanly when laterality, numbers, and follow-up precautions are documented', () => {
    const note = [
      'History: Right knee swelling for 3 days. Bilateral lungs clear.',
      'Objective: BP 146/92 mmHg.',
      'Plan: Naproxen 500 mg BID for 7 days. Follow up in 2 weeks or go to the emergency department if red flags develop.',
    ].join('\n');
    const transcript = 'Clinician: BP is 146/92 mmHg. Take naproxen 500 mg twice daily for 7 days.';

    const audit = auditVisitCompleteness(note, transcript);
    expect(audit.blanksCount).toBe(0);
    expect(audit.lateralityWarnings).toEqual([]);
    expect(audit.transcriptNumbersOmitted).toEqual([]);
    expect(audit.missingFollowUpNotice).toBe(false);
  });
});
