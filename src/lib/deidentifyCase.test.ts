import { describe, expect, it } from 'vitest';
import { deidentifyCaseText } from './deidentifyCase';

describe('browser-only case de-identification helper', () => {
  it('flags and strips Ontario health cards, names, phones, emails, postal codes and calendar dates', () => {
    const raw = [
      'Patient: Jane Doe (OHIP 1234-567-890 AB)',
      'Seen on 2026-10-14; phone (416) 555-0192; jane.doe@example.ca; M5V 2T6.',
      '62-year-old with 3 weeks of exertional dyspnea, eGFR 44, HbA1c 7.9%.',
    ].join('\n');

    const result = deidentifyCaseText(raw);
    expect(result.findings.length).toBeGreaterThanOrEqual(6);
    expect(result.cleaned).not.toContain('Jane Doe');
    expect(result.cleaned).not.toContain('1234-567-890');
    expect(result.cleaned).not.toContain('416');
    expect(result.cleaned).not.toContain('jane.doe@example.ca');
    expect(result.cleaned).not.toContain('M5V 2T6');
    expect(result.cleaned).not.toContain('2026-10-14');
    // Preserves clinical age, duration and lab values
    expect(result.cleaned).toContain('62-year-old');
    expect(result.cleaned).toContain('3 weeks');
    expect(result.cleaned).toContain('eGFR 44');
  });
});
