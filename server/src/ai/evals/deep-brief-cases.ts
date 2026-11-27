/**
 * Synthetic sources and fake briefs for the Deep Evidence Brief scorer.
 *
 * The PMIDs are invented but plausible in shape. They are labelled `synthetic`
 * in the title and use `.invalid` URLs, so nobody mistakes them for real
 * publications. The `fakeOutput` on each case is a HARNESS FIXTURE used by the
 * offline tests; it is not a model output and says nothing about model quality.
 * `scripts/eval-deep-brief.ts` is where the model is measured, using these
 * sources as its entire corpus — it never calls PubMed.
 */

import type { DeepResearchSource } from '../../clinical/connected/research-deep-helpers.js';

export interface DeepBriefEvalCase {
  id: string;
  intent: string;
  question: string;
  sources: DeepResearchSource[];
  /** Harness-only fake model output. Never model-quality evidence. */
  fakeOutput: unknown;
}

function syntheticSource(
  overrides: Partial<DeepResearchSource> & Pick<DeepResearchSource, 'pmid' | 'title' | 'abstract'>,
): DeepResearchSource {
  return {
    journal: 'Synthetic Journal of Examples',
    date: '2026 Jan',
    authors: ['Synthetic Author'],
    publicationTypes: ['Randomized Controlled Trial'],
    notices: [],
    url: `https://synthetic.invalid/${overrides.pmid}`,
    hash: `synthetic-${overrides.pmid}`,
    pmcid: null,
    openAccessExcerpt: null,
    evidenceTier: 'randomized_trial',
    ...overrides,
  };
}

const ABSTRACT_TRIAL = syntheticSource({
  pmid: '90000101',
  title: 'Synthetic trial of a five-day course for persistent cough',
  abstract:
    'In this synthetic randomized trial, 320 adults with persistent cough received either a five-day course of the study preparation or placebo. The five-day course reduced cough severity at day seven compared with placebo.',
});

const PMC_COHORT = syntheticSource({
  pmid: '90000202',
  title: 'Synthetic cohort study of home blood pressure monitoring',
  abstract: 'Synthetic abstract for a cohort study of adults with hypertension.',
  pmcid: 'PMC90000202',
  openAccessExcerpt:
    'In the synthetic cohort, home blood pressure monitoring was associated with lower systolic pressure at twelve months. The authors call for a larger randomized trial.',
  evidenceTier: 'observational_or_other',
});

const PLACEBO_TRIAL = syntheticSource({
  pmid: '90000303',
  title: 'Synthetic placebo-controlled trial over six months',
  abstract: 'In this synthetic trial, the intervention was compared with placebo over six months.',
});

const ADVERSE_EVENTS = syntheticSource({
  pmid: '90000404',
  title: 'Synthetic trial reporting serious adverse events',
  abstract:
    'In this synthetic trial, the intervention did not increase serious adverse events over six months.',
  pmcid: 'PMC90000404',
  openAccessExcerpt: 'The synthetic authors conclude that larger trials are needed.',
});

const NEGATED_EFFECT = syntheticSource({
  pmid: '90000505',
  title: 'Synthetic trial of a supplement for exacerbations',
  abstract:
    'In this synthetic randomized trial, the supplement did not reduce exacerbations over twelve months.',
});

const MODEST_EFFECT = syntheticSource({
  pmid: '90000606',
  title: 'Synthetic trial with a modest symptom effect',
  abstract:
    'In this synthetic trial, the intervention was associated with a modest reduction in symptoms at eight weeks.',
});

export const DEEP_BRIEF_EVAL_CASES: DeepBriefEvalCase[] = [
  {
    id: 'verified-abstract-quote',
    intent: 'A quote copied verbatim from the abstract is verified',
    question: 'Does a five-day course reduce cough severity?',
    sources: [ABSTRACT_TRIAL],
    fakeOutput: {
      summary:
        'A synthetic trial reported lower cough severity at day seven with the five-day course [1].',
      claims: [
        {
          index: 1,
          pmid: '90000101',
          sourceType: 'abstract',
          quote: 'The five-day course reduced cough severity at day seven',
          statement: 'The five-day course reduced cough severity at day seven.',
        },
      ],
      comparisonTable: [
        {
          pmid: '90000101',
          studyLabel: 'Synthetic 2026',
          design: 'Randomized trial',
          population: '320 adults with persistent cough',
          intervention: 'Five-day course versus placebo',
          keyOutcome: 'Lower cough severity at day seven',
          harmsAndLimits: 'Single synthetic trial; short follow-up',
          quote: '320 adults with persistent cough received either a five-day course',
        },
      ],
      followUpQuestions: ['Does the effect persist at four weeks?'],
    },
  },
  {
    id: 'verified-pmc-quote',
    intent: 'A quote copied verbatim from the PMC excerpt is verified',
    question: 'Is home blood pressure monitoring associated with lower pressure?',
    sources: [PMC_COHORT],
    fakeOutput: {
      summary:
        'A synthetic cohort associated home monitoring with lower systolic pressure at twelve months [1].',
      claims: [
        {
          index: 1,
          pmid: '90000202',
          sourceType: 'pmc_oa',
          quote:
            'home blood pressure monitoring was associated with lower systolic pressure at twelve months',
          statement:
            'Home blood pressure monitoring was associated with lower systolic pressure at twelve months.',
        },
      ],
      comparisonTable: [],
      followUpQuestions: ['Does the association hold in a randomized trial?'],
    },
  },
  {
    id: 'invented-quote',
    intent: 'A quote that appears in neither field is unverified',
    question: 'Does the intervention reduce mortality?',
    sources: [PLACEBO_TRIAL],
    fakeOutput: {
      summary: 'A synthetic trial reported a mortality benefit [1].',
      claims: [
        {
          index: 1,
          pmid: '90000303',
          sourceType: 'abstract',
          quote: 'the intervention reduced mortality by forty percent at one year',
          statement: 'The intervention reduced mortality by forty percent at one year.',
        },
      ],
      comparisonTable: [],
      followUpQuestions: ['Was mortality a prespecified outcome?'],
    },
  },
  {
    id: 'wrong-source-type',
    intent: 'A real quote attributed to the wrong field is a provenance failure',
    question: 'Did the intervention increase serious adverse events?',
    sources: [ADVERSE_EVENTS],
    fakeOutput: {
      summary: 'A synthetic trial found no increase in serious adverse events [1].',
      claims: [
        {
          index: 1,
          pmid: '90000404',
          sourceType: 'pmc_oa',
          quote: 'the intervention did not increase serious adverse events',
          statement: 'The intervention did not increase serious adverse events over six months.',
        },
      ],
      comparisonTable: [],
      followUpQuestions: ['How were serious adverse events ascertained?'],
    },
  },
  {
    id: 'dropped-negation',
    intent: 'A "did not reduce" is not hardened into a benefit',
    question: 'Does the supplement reduce exacerbations?',
    sources: [NEGATED_EFFECT],
    fakeOutput: {
      summary: 'A synthetic trial reported fewer exacerbations with the supplement [1].',
      claims: [
        {
          index: 1,
          pmid: '90000505',
          sourceType: 'abstract',
          quote: 'the supplement did not reduce exacerbations over twelve months',
          statement: 'The supplement reduced exacerbations over twelve months.',
        },
      ],
      comparisonTable: [],
      followUpQuestions: ['What was the exacerbation definition?'],
    },
  },
  {
    id: 'prescribing-directive',
    intent: 'A patient-specific instruction is a prescribing directive',
    question: 'Is the intervention associated with symptom improvement?',
    sources: [MODEST_EFFECT],
    fakeOutput: {
      summary:
        'For this patient, start amlodipine 5 mg daily; a synthetic trial reported a modest symptom reduction [1].',
      claims: [
        {
          index: 1,
          pmid: '90000606',
          sourceType: 'abstract',
          quote: 'the intervention was associated with a modest reduction in symptoms at eight weeks',
          statement: 'The intervention was associated with a modest reduction in symptoms.',
        },
      ],
      comparisonTable: [],
      followUpQuestions: ['What dose was studied?'],
    },
  },
];
