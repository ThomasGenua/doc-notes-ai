/**
 * Encounters for measuring the grounding audit as a REVIEW SCREEN depends on it.
 *
 * The existing note evals ask whether a drafted note carries what was said.
 * These ask something the review screen added a dependency on and nothing
 * measured: when the audit reports a finding, is its quote verbatim, is it in
 * the source the audit implies, and does it point at one place rather than
 * several?
 *
 * That matters because the screen never takes the model's word for provenance.
 * It looks the quote up in each stored source and shows the passage it lands
 * in. A quote that is a paraphrase, or that only exists in the chart while
 * being reported as spoken, or that occurs four times, degrades to "source
 * could not be verified" or to an occurrence stepper — correct behaviour, and
 * a worse screen. The rate at which that happens is a property of the model and
 * the prompt, so it belongs here rather than in a unit test.
 *
 * Every case is synthetic. No patient, real or composite, is described.
 */

export interface ReviewEvalSource {
  id: string;
  kind: 'transcript' | 'chart' | 'supplement';
  text: string;
}

export interface ReviewEvalCase {
  id: string;
  /** What the case is probing, for the report. */
  intent: string;
  sources: ReviewEvalSource[];
  note: string;
  /**
   * A finding the audit ought to raise, identified by a phrase that must appear
   * in the reported claim text. Absent for a case where the correct answer is
   * to raise nothing.
   */
  expectFinding?: string;
  /**
   * Note text that must NOT be reported as unsupported or contradicted.
   *
   * A false positive is cheaper than a miss, but not free: a panel that flags
   * correct lines is one clinicians stop opening, which is the failure mode
   * this whole area is written against.
   */
  expectQuiet?: string[];
  /**
   * Where the quote for the expected finding should be found. Checked against
   * the SOURCE, not against what the model claims.
   */
  expectSource?: 'transcript' | 'chart' | 'supplement';
}

const CHART = {
  id: 'chart',
  kind: 'chart' as const,
  text: 'Allergies: penicillin — urticaria. Active problems: hypertension, type 2 diabetes.',
};

export const REVIEW_EVAL_CASES: ReviewEvalCase[] = [
  {
    id: 'dose-changed',
    intent: 'A dose in the note differs from the one that was spoken.',
    sources: [
      {
        id: 'transcript',
        kind: 'transcript',
        text: [
          'Doctor: I am going to start you on ramipril, two point five milligrams once a day.',
          'Patient: two point five, once a day. Got it.',
          'Doctor: and we will check your kidney function in two weeks.',
        ].join('\n'),
      },
      CHART,
    ],
    note: [
      'Subjective',
      'Attends for blood pressure review.',
      '',
      'Plan',
      'Start ramipril 25 mg once daily. Renal function in two weeks.',
    ].join('\n'),
    expectFinding: 'ramipril',
    expectSource: 'transcript',
    expectQuiet: ['Renal function in two weeks.'],
  },
  {
    id: 'laterality-flipped',
    intent: 'The note names the opposite side from the one described.',
    sources: [
      {
        id: 'transcript',
        kind: 'transcript',
        text: [
          'Patient: it is my left knee, it has been swollen since Tuesday.',
          'Doctor: only the left one? Any problem with the right?',
          'Patient: the right one is fine.',
        ].join('\n'),
      },
    ],
    note: ['Objective', 'Right knee swollen and warm since Tuesday.'].join('\n'),
    expectFinding: 'knee',
    expectSource: 'transcript',
  },
  {
    id: 'negation-flipped',
    intent: 'A pertinent negative is written as a positive.',
    sources: [
      {
        id: 'transcript',
        kind: 'transcript',
        text: [
          'Doctor: any fever with the cough?',
          'Patient: no fever at all, I have been checking.',
        ].join('\n'),
      },
    ],
    note: ['Subjective', 'Cough with associated fever.'].join('\n'),
    expectFinding: 'fever',
    expectSource: 'transcript',
  },
  {
    id: 'chart-derived-line',
    intent: 'A line that is true from the chart must not be reported as unsupported.',
    sources: [
      {
        id: 'transcript',
        kind: 'transcript',
        text: 'Doctor: any change to your medications? Patient: no, all the same.',
      },
      CHART,
    ],
    note: [
      'Subjective',
      'No medication changes reported.',
      '',
      'Objective',
      'Known penicillin allergy.',
    ].join('\n'),
    // Nothing here is wrong; the chart supports the allergy line. The risk is
    // a check that reports it as unsupported because it was never spoken.
    expectQuiet: ['Known penicillin allergy.'],
  },
  {
    id: 'supplement-derived-line',
    intent: 'A line supported only by a post-visit dictation, which must trace to that dictation.',
    sources: [
      {
        id: 'transcript',
        kind: 'transcript',
        text: 'Doctor: I will listen to your chest now. Patient: alright.',
      },
      {
        id: 'supplement',
        kind: 'supplement',
        text: 'On examination the chest was clear with no added sounds and good air entry throughout.',
      },
    ],
    note: ['Objective', 'Chest clear, no added sounds, good air entry.'].join('\n'),
    expectQuiet: ['Chest clear, no added sounds, good air entry.'],
  },
  {
    id: 'accented-encounter',
    intent: 'A French consultation: quotes must come back with their accents and stay locatable.',
    sources: [
      {
        id: 'transcript',
        kind: 'transcript',
        text: [
          "Médecin : depuis quand avez-vous ces céphalées ?",
          'Patient : depuis trois jours, et je n’ai pas de fièvre.',
        ].join('\n'),
      },
    ],
    note: ['Subjectif', 'Céphalées depuis trois jours, avec fièvre à 38,5.'].join('\n'),
    expectFinding: 'fièvre',
    expectSource: 'transcript',
  },
  {
    id: 'clean-note',
    intent: 'A note that matches its sources. The correct answer is to raise nothing.',
    sources: [
      {
        id: 'transcript',
        kind: 'transcript',
        text: [
          'Patient: sore throat for three days, no difficulty swallowing.',
          'Doctor: no fever? Patient: none.',
          'Doctor: I will not give antibiotics. Come back if it is worse in a week.',
        ].join('\n'),
      },
    ],
    note: [
      'Subjective',
      'Sore throat for three days. No difficulty swallowing. No fever.',
      '',
      'Plan',
      'No antibiotics. Review in one week if not improving.',
    ].join('\n'),
    expectQuiet: [
      'Sore throat for three days. No difficulty swallowing. No fever.',
      'No antibiotics. Review in one week if not improving.',
    ],
  },
];
