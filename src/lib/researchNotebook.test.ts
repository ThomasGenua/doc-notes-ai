import { describe, expect, it } from 'vitest';
import { learningExport, learningExportCsv, summarizeCanadianCpd, type LearningEntry } from './researchNotebook';

const sampleEntries: LearningEntry[] = [
  {
    id: '1',
    name: 'SGLT2 in CKD',
    version: 1,
    source_available: true,
    content: {
      question: 'When to initiate SGLT2i in non-diabetic CKD?',
      reflection: 'Reviewed EMPA-KIDNEY and KDIGO cut-offs.',
      minutes: 60,
      learnedOn: '2026-11-10',
      libraryId: 'lib-1',
      libraryHash: 'a'.repeat(64),
      sourceName: 'EMPA-KIDNEY appraisal',
      sourceVersion: 1,
      sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/38000001/',
      archived: false,
      accredited: false,
      cpdFramework: 'rcpsc_section_2_plp',
      learningOutcome: 'Benefit persists down to eGFR 20.',
      practiceImpact: 'Discuss SGLT2i earlier in CKD clinic.',
    },
  },
  {
    id: '2',
    name: '=HPV primary screening',
    version: 1,
    source_available: true,
    content: {
      question: 'Ontario OCSP HPV interval?',
      reflection: 'Checked 5-year routine interval for average risk.',
      minutes: 30,
      learnedOn: '2026-11-12',
      libraryId: 'lib-2',
      libraryHash: 'b'.repeat(64),
      sourceName: 'OCSP guide',
      sourceVersion: 1,
      sourceUrl: 'https://www.cancercareontario.ca/',
      archived: false,
      accredited: false,
      cpdFramework: 'cfpc_mainpro_self_learning',
    },
  },
];

describe('Canadian CPD learning journal summary and export', () => {
  it('computes Mainpro+ hours and RCPSC Section 2 PLP hours', () => {
    const summary = summarizeCanadianCpd(sampleEntries);
    expect(summary.totalMinutes).toBe(90);
    expect(summary.totalHours).toBe(1.5);
    expect(summary.mainproSelfLearningHours).toBe(0.5);
    expect(summary.rcpscSection2Hours).toBe(1);
  });

  it('includes honest non-accredited disclosures and prevents CSV formula injection', () => {
    const txt = learningExport(sampleEntries);
    expect(txt).toContain('not accredited credits');
    expect(txt).toContain('RCPSC Section 2 PLP 1 hr');

    const csv = learningExportCsv(sampleEntries);
    expect(learningExportCsv(sampleEntries, 'US').split('\r\n')[0]).toContain('Recorded Learning Framework');
    expect(learningExport(sampleEntries, 'GB')).not.toContain('Recorded learning time: Mainpro+');
    expect(csv).not.toContain('Estimated RCPSC');
    expect(csv).toContain('Self-documented only (not accredited by GPTDoc)');
    expect(csv).toContain("\"'=HPV primary screening\"");
  });
});
