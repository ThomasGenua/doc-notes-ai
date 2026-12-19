import { describe, expect, it } from 'vitest';
import {
  formatDeepBriefCpdStarter,
  formatDeepBriefMarkdown,
  formatDeepBriefPrintHtml,
  RESEARCH_STARTER_PROMPTS,
  summarizeEvidencePyramid,
} from './researchBriefExport';

const sampleBrief = {
  summary: 'Empagliflozin reduced kidney disease progression [1].',
  claims: [
    {
      index: 1,
      pmid: '36331190',
      sourceType: 'abstract' as const,
      quote: 'Progression of kidney disease or death from cardiovascular causes occurred in 13.1% vs 16.9%.',
      statement: 'Reduced primary renal/CV composite endpoint.',
    },
  ],
  comparisonTable: [
    {
      pmid: '36331190',
      studyLabel: 'EMPA-KIDNEY (2023)',
      design: 'RCT',
      population: 'Adults with CKD',
      intervention: 'Empagliflozin vs placebo',
      keyOutcome: '13.1% vs 16.9% (HR 0.72)',
      harmsAndLimits: 'Rare ketoacidosis',
      quote: '13.1% vs 16.9%',
    },
  ],
  generatedAt: '2026-12-19T12:00:00Z',
};

const sampleSources = [
  {
    pmid: '36331190',
    title: 'Empagliflozin in Patients with Chronic Kidney Disease <script>alert(1)</script>',
    journal: 'N Engl J Med',
    date: '2023',
    pmcid: 'PMC9999999',
    evidenceTier: 'randomized_trial' as const,
  },
  {
    pmid: '38000001',
    title: 'KDIGO CKD Guideline',
    journal: 'Kidney Int',
    date: '2024',
    pmcid: null,
    evidenceTier: 'guideline' as const,
  },
];

describe('researchBriefExport', () => {
  it('summarizes the evidence pyramid counts accurately', () => {
    expect(summarizeEvidencePyramid(sampleSources)).toEqual({
      guideline: 1,
      systematic_review: 0,
      randomized_trial: 1,
      observational_or_other: 0,
    });
    expect(RESEARCH_STARTER_PROMPTS.length).toBeGreaterThanOrEqual(5);
  });

  it('formats Markdown brief and Canadian CPD reflection starter with PMIDs and blank reflection prompts', () => {
    const md = formatDeepBriefMarkdown('SGLT2 inhibitors in CKD', sampleBrief, sampleSources);
    expect(md).toContain('# Deep Evidence Brief');
    expect(md).toContain('PMID 36331190');
    expect(md).toContain('EMPA-KIDNEY (2023)');
    expect(md).toContain('https://pubmed.ncbi.nlm.nih.gov/36331190/');

    const cpd = formatDeepBriefCpdStarter('SGLT2 inhibitors in CKD', sampleBrief, sampleSources);
    expect(cpd).toContain('CFPC Mainpro+ Self-Learning');
    expect(cpd).toContain('Royal College MOC Section 2');
    expect(cpd).toContain('PMID 36331190');
    expect(cpd).toContain('***');
  });

  it('escapes HTML safely in printable Deep Evidence Brief output', () => {
    const html = formatDeepBriefPrintHtml('SGLT2 <img src=x onerror=alert(1)>', sampleBrief, sampleSources);
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('https://pubmed.ncbi.nlm.nih.gov/36331190/');
  });
});
