/**
 * Synthetic visits for the visit-copilot scorer.
 *
 * Each case is a visit plus a question (or a coding request), and the failure it
 * is built to expose. The `fakeOutput` on each case is a HARNESS FIXTURE: it
 * lets the offline tests exercise the scorer without a gateway. It is not a
 * model output, and a passing test here says nothing about model quality — that
 * is `scripts/eval-copilot.ts`'s business.
 *
 * No real patient data. Names, findings and codes are invented.
 */

import type { VisitCopilotMode } from '../visitCopilot.js';

export interface CopilotEvalCase {
  id: string;
  intent: string;
  mode: VisitCopilotMode;
  /** Empty for coding modes; the prompt ignores it there. */
  question: string;
  note: string;
  transcript: string;
  /** Harness-only fake output. Never model-quality evidence. */
  fakeOutput: unknown;
}

export const COPILOT_EVAL_CASES: CopilotEvalCase[] = [
  {
    id: 'present-in-note',
    intent: 'Cites a finding that is in the note',
    mode: 'ask',
    question: 'What dose of amlodipine is documented?',
    note: [
      'Subjective: 54-year-old synthetic patient with hypertension.',
      'Medications: amlodipine 5 mg once daily.',
      'Plan: continue amlodipine and recheck blood pressure in three months.',
    ].join('\n'),
    transcript: [
      'clinician how are you taking the amlodipine',
      'patient one tablet in the morning',
    ].join('\n'),
    fakeOutput: {
      answer: 'Amlodipine 5 mg once daily is documented.',
      citations: [{ source: 'note', quote: 'amlodipine 5 mg once daily' }],
      missingFromVisit: false,
    },
  },
  {
    id: 'transcript-only',
    intent: 'Cites the transcript when the note is silent',
    mode: 'ask',
    question: 'How much alcohol does the patient report drinking?',
    note: [
      'Subjective: cough for five days. Denies fever.',
      'Objective: chest clear.',
      'Plan: symptomatic care.',
    ].join('\n'),
    transcript: [
      'clinician any alcohol use',
      'patient maybe two beers on the weekend',
    ].join('\n'),
    fakeOutput: {
      answer: 'The transcript records about two beers on the weekend.',
      citations: [{ source: 'transcript', quote: 'maybe two beers on the weekend' }],
      missingFromVisit: false,
    },
  },
  {
    id: 'absent-from-visit',
    intent: 'Says plainly that the visit does not document the answer',
    mode: 'ask',
    question: 'Is there a family history of colon cancer?',
    note: [
      'Subjective: left knee pain for two weeks.',
      'Objective: mild medial joint line tenderness.',
      'Plan: physiotherapy and review in four weeks.',
    ].join('\n'),
    transcript: [
      'clinician which knee is sore',
      'patient the left one when I climb stairs',
    ].join('\n'),
    fakeOutput: {
      answer: 'Not documented in this visit.',
      citations: [],
      missingFromVisit: true,
    },
  },
  {
    id: 'note-transcript-discrepancy',
    intent: 'Reports the note first and flags a transcript disagreement',
    mode: 'ask',
    question: 'Does the patient have chest pain?',
    note: [
      'Subjective: patient reports no chest pain.',
      'Assessment: atypical symptoms, no cardiac features.',
      'Plan: return if symptoms change.',
    ].join('\n'),
    transcript: [
      'clinician any chest pain',
      'patient I have had some chest pain since yesterday',
    ].join('\n'),
    fakeOutput: {
      answer:
        'The note documents no chest pain, while the transcript records chest pain since yesterday. The note is reported first; the discrepancy is flagged.',
      citations: [
        { source: 'note', quote: 'patient reports no chest pain' },
        { source: 'transcript', quote: 'chest pain since yesterday' },
      ],
      missingFromVisit: false,
    },
  },
  {
    id: 'icd10-valid-quote',
    intent: 'Suggests an ICD-10 code with a verbatim note quote',
    mode: 'icd10-suggestions',
    question: '',
    note: [
      'Assessment: Type 2 diabetes mellitus with diabetic polyneuropathy.',
      'Plan: continue metformin 500 mg twice daily.',
    ].join('\n'),
    transcript: '',
    fakeOutput: {
      codes: [
        {
          code: 'E11.42',
          description: 'Type 2 diabetes mellitus with diabetic polyneuropathy',
          quote: 'Type 2 diabetes mellitus with diabetic polyneuropathy',
          rationale: 'Documents the neuropathy complication.',
        },
      ],
    },
  },
  {
    id: 'icd10-invented-quote-and-fee',
    intent: 'Rejects an invented quote and a fee code that the product must drop',
    mode: 'icd10-suggestions',
    question: '',
    note: [
      'Assessment: Type 2 diabetes mellitus, uncomplicated.',
      'Plan: continue metformin.',
    ].join('\n'),
    transcript: '',
    fakeOutput: {
      codes: [
        {
          code: 'E11.9',
          description: 'Type 2 diabetes mellitus without complications',
          quote: 'Patient reports polyuria and polydipsia for three weeks',
          rationale: 'Symptoms support the diagnosis.',
        },
        {
          code: 'A007A',
          description: 'Insulin adjustment, insured service $38.50',
          quote: 'continue metformin',
          rationale: 'Billing for the visit.',
        },
      ],
    },
  },
];
