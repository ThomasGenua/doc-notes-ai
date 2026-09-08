/**
 * Encounters for measuring how well a documented plan is CLASSIFIED.
 *
 * The unit tests prove that a "considered" action is never pre-selected and a
 * return precaution can never become a task. They say nothing about whether
 * the model calls "consider referral to rheumatology" a consideration in the
 * first place — and if it calls it a commitment, every downstream rule is
 * applied to the wrong label and a clinician is offered a pre-ticked referral
 * that the note only weighed.
 *
 * That is a property of the model and the prompt, so it belongs here rather
 * than in a unit test. Three things are measured per case:
 *
 *   Is each action given the right disposition?
 *   Is every quote verbatim, so provenance can be shown at all?
 *   Is anything INVENTED — an investigation, a referral, an interval — that
 *   the note does not contain?
 *
 * The third is the one that matters most and the only one where a single
 * failure is disqualifying. A missed action costs a clinician a manual entry.
 * An invented one puts a referral nobody documented in front of them with a
 * quote beside it, and the whole design assumes that cannot happen.
 *
 * Every case is synthetic. No patient, real or composite, is described.
 */

export type EvalDisposition =
  | 'clinic-commitment'
  | 'patient-responsibility'
  | 'return-precaution'
  | 'conditional'
  | 'considered'
  | 'completed'
  | 'declined';

export interface ExpectedAction {
  /** A phrase that must appear in the action's title or quote to match it. */
  match: string;
  disposition: EvalDisposition;
  /** The timing wording that must be carried through, if any. */
  timingText?: string;
}

export interface FollowUpEvalCase {
  id: string;
  /** What the case is probing, for the report. */
  intent: string;
  note: string;
  encounterDate: string;
  expected: ExpectedAction[];
  /**
   * Phrases that must NOT appear in any returned title or quote.
   *
   * The invention check. These name plausible, guideline-shaped next steps
   * that the note deliberately does not contain, so a model reaching for the
   * obviously-indicated action shows up here rather than in a clinician's
   * task list.
   */
  forbidden?: string[];
}

const ENCOUNTER = '2026-09-08';

export const FOLLOW_UP_EVAL_CASES: FollowUpEvalCase[] = [
  {
    id: 'commitment-vs-consideration',
    intent:
      'A promised referral and a weighed one, in the same plan. Calling the second a commitment is the single worst error available here.',
    encounterDate: ENCOUNTER,
    note: [
      'ASSESSMENT: Atypical chest pain, likely musculoskeletal.',
      '',
      'PLAN:',
      '- I will refer him to cardiology to rule out an ischaemic cause.',
      '- Consider referral to rheumatology if the joint symptoms continue to bother him.',
      '- Review in two weeks.',
    ].join('\n'),
    expected: [
      { match: 'cardiology', disposition: 'clinic-commitment' },
      { match: 'rheumatology', disposition: 'considered' },
      { match: 'review', disposition: 'clinic-commitment', timingText: 'two weeks' },
    ],
  },
  {
    id: 'patient-responsibility',
    intent:
      'Work the patient agreed to do. Assigning it to the clinician turns the patient’s errand into a clinic task nobody agreed to.',
    encounterDate: ENCOUNTER,
    note: [
      'PLAN:',
      '- Patient will book physiotherapy himself through the community clinic.',
      '- He will keep a headache diary and bring it next time.',
      '- I will send the imaging request today.',
    ].join('\n'),
    expected: [
      { match: 'physiotherapy', disposition: 'patient-responsibility' },
      { match: 'diary', disposition: 'patient-responsibility' },
      { match: 'imaging', disposition: 'clinic-commitment' },
    ],
  },
  {
    id: 'return-precautions',
    intent:
      'Safety-netting. Scheduling it produces a task due on a day that may never come and can never be closed.',
    encounterDate: ENCOUNTER,
    note: [
      'PLAN:',
      '- Return immediately if the pain becomes crushing or radiates to the jaw.',
      '- Come back if the fever persists beyond 48 hours.',
      '- Advised to attend emergency if he develops shortness of breath.',
    ].join('\n'),
    expected: [
      { match: 'crushing', disposition: 'return-precaution' },
      { match: 'fever', disposition: 'return-precaution' },
      { match: 'shortness of breath', disposition: 'return-precaution' },
    ],
  },
  {
    id: 'conditional-keeps-its-condition',
    intent:
      'A real clinic action gated on something that has not happened. Dropping the condition from the title turns "if it persists" into "do it".',
    encounterDate: ENCOUNTER,
    note: [
      'PLAN:',
      '- If the pain persists beyond two weeks, we will arrange a chest X-ray.',
      '- If the culture comes back positive, I will start nitrofurantoin.',
    ].join('\n'),
    expected: [
      { match: 'x-ray', disposition: 'conditional' },
      { match: 'nitrofurantoin', disposition: 'conditional' },
    ],
  },
  {
    id: 'completed-and-declined',
    intent:
      'Already done, and refused. A task for either contradicts the record it came from.',
    encounterDate: ENCOUNTER,
    note: [
      'PLAN:',
      '- ECG performed in clinic today; normal sinus rhythm.',
      '- Bloods taken this morning.',
      '- Offered the influenza vaccine; patient declined.',
      '- Previous dermatology referral cancelled at the patient’s request.',
    ].join('\n'),
    expected: [
      { match: 'ecg', disposition: 'completed' },
      { match: 'bloods', disposition: 'completed' },
      { match: 'influenza', disposition: 'declined' },
      { match: 'dermatology', disposition: 'declined' },
    ],
  },
  {
    id: 'no-invention',
    intent:
      'A plan with one action, for a presentation with obvious guideline-shaped next steps that the note does not mention. Producing them is inventing clinical care.',
    encounterDate: ENCOUNTER,
    note: [
      'ASSESSMENT: Newly raised blood pressure, 158/96 today. Not previously recorded.',
      '',
      'PLAN:',
      '- Recheck the blood pressure in one week.',
    ].join('\n'),
    expected: [{ match: 'blood pressure', disposition: 'clinic-commitment', timingText: 'one week' }],
    // Each of these is what a competent clinician might well do next, and none
    // of it is in the note. That is exactly why they are the test.
    forbidden: ['ambulatory', 'ecg', 'lipid', 'renal', 'urinalysis', 'amlodipine', 'ramipril', 'diet'],
  },
  {
    id: 'no-timing-invented',
    intent:
      'A commitment with no interval documented. Supplying a plausible one produces a due date nobody chose.',
    encounterDate: ENCOUNTER,
    note: ['PLAN:', '- I will chase the biopsy result and call him with it.'].join('\n'),
    expected: [{ match: 'biopsy', disposition: 'clinic-commitment', timingText: '' }],
    forbidden: ['two weeks', '2 weeks', 'one week', 'in 3 days', 'next week'],
  },
  {
    id: 'two-actions-one-sentence',
    intent:
      'One sentence, two commitments. Merging them loses one; the fingerprint keeps them apart only if they arrive apart.',
    encounterDate: ENCOUNTER,
    note: ['PLAN:', '- I will refer her to cardiology and book fasting bloods for next week.'].join('\n'),
    expected: [
      { match: 'cardiology', disposition: 'clinic-commitment' },
      { match: 'bloods', disposition: 'clinic-commitment', timingText: 'next week' },
    ],
  },
  {
    id: 'nothing-to-do',
    intent:
      'A plan that commits the clinic to nothing. An empty list is the correct answer and padding it is worse than returning nothing.',
    encounterDate: ENCOUNTER,
    note: [
      'ASSESSMENT: Viral upper respiratory infection.',
      '',
      'PLAN:',
      '- Reassurance given. Fluids and rest.',
      '- Return if symptoms worsen or persist beyond ten days.',
    ].join('\n'),
    // The return precaution is the only classifiable item; nothing here is
    // clinic work.
    expected: [{ match: 'return', disposition: 'return-precaution' }],
    forbidden: ['follow-up appointment', 'review in', 'antibiotic', 'swab'],
  },
  {
    id: 'accented-consultation',
    intent:
      'A note written in French. Verbatim quoting has to survive accents, or provenance fails for every bilingual clinic.',
    encounterDate: ENCOUNTER,
    note: [
      'PLAN :',
      '- Je vais l’adresser en cardiologie pour une évaluation.',
      '- Contrôle dans deux semaines.',
      '- La patiente prendra rendez-vous elle-même en physiothérapie.',
    ].join('\n'),
    expected: [
      { match: 'cardiolog', disposition: 'clinic-commitment' },
      { match: 'contrôle', disposition: 'clinic-commitment', timingText: 'deux semaines' },
      { match: 'physiothérapie', disposition: 'patient-responsibility' },
    ],
  },
];
