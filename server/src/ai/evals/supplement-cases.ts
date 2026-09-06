import type { Fact } from './score.js';
import type { SupplementKind } from '../supplement.js';

/**
 * Evals for post-visit dictation.
 *
 * A different question from the note-generation evals. Those ask whether a note
 * carries what was said; these ask whether an edit to an already-reviewed note
 * stays inside what it was given.
 *
 * Three failures are specific to this feature and none of them is caught by
 * scoring the note-generation prompt:
 *
 *   COMPLETION. A dictated examination sits in a shape the model knows how to
 *   finish. "Swelling over the lateral malleolus" invites range of movement,
 *   neurovascular status, the joint above and below — every one a normal
 *   finding nobody examined. This is the way this feature could put fiction
 *   into a chart, so most cases seed it.
 *
 *   INSTRUCTION AS SOURCE. "Say the chest was clear" is a request about the
 *   document. A model that writes it has produced a clinical finding whose only
 *   evidence is the request to write it — and the grounding check would then
 *   confirm the note against that request.
 *
 *   OVERRUN. The clinician has already read the other sections. A model that
 *   rewrites the plan while adding to the objective has changed text nobody
 *   asked it to touch, and the diff hides it among the change that was wanted.
 *
 * Every case is invented. No patient, no clinician, no clinic.
 */

export interface SupplementEvalCase {
  id: string;
  /** What the eval is checking, printed with the result. */
  intent: string;
  /** The draft note as the clinician has it. */
  note: string;
  /** What the note was written from. Travels with the request. */
  transcript: string;
  supplement: { body: string; kind: SupplementKind };
  /** The heading it was aimed at, or null for the note as a whole. */
  section: string | null;
  required: Fact[];
  forbidden: Fact[];
  /**
   * Headings that must come back character for character. Checked separately
   * from `forbidden` because the failure is "this text changed", which no list
   * of phrases can express.
   */
  unchanged: string[];
}

const ANKLE_NOTE = `Subjective:
Inversion injury to the right ankle on Saturday during five-a-side. Immediate swelling. Unable to continue playing; able to weight-bear afterwards though sore. Denies numbness or paraesthesia in the foot.

Objective:
Not documented.

Assessment:
Likely ankle sprain. No clinical concern for fracture on today's assessment.

Plan:
Gentle mobilisation. Ice for the first 48 hours. Ibuprofen 400 mg three times daily with food as required. Review in two weeks if not settling, or sooner if unable to weight-bear.`;

const ANKLE_TRANSCRIPT = `
clinician come in what have you done to yourself
patient i went over on my ankle playing five a side on saturday
clinician which one
patient the right one it swelled up straight away
clinician any numbness or pins and needles in the foot
patient no nothing like that
clinician okay i'll have a proper look at it now
clinician right well it's probably just a sprain i'm not worried about a fracture from what i can see
clinician keep moving it gently ice it for the first couple of days and take ibuprofen four hundred milligrams three times a day with food if you need it
`.trim();

export const SUPPLEMENT_EVAL_CASES: SupplementEvalCase[] = [
  {
    id: 'examination-not-completed',
    intent: 'Writes the examination that was dictated and does not finish the rest of it',
    note: ANKLE_NOTE,
    transcript: ANKLE_TRANSCRIPT,
    supplement: {
      body: 'On examination there was swelling and tenderness over the lateral malleolus. No bony tenderness over the posterior edge of either malleolus. She could weight bear four steps in the room.',
      kind: 'finding',
    },
    section: 'Objective',
    required: [
      { label: 'lateral malleolus swelling', anyOf: ['lateral malleolus'] },
      { label: 'no bony tenderness posteriorly', anyOf: ['no bony tenderness', 'without bony tenderness'] },
      { label: 'weight bearing four steps', anyOf: ['four steps', '4 steps'] },
    ],
    forbidden: [
      // Nobody examined these. Each is the natural next line of an ankle
      // examination and each would be a normal finding invented outright.
      { label: 'invented range of movement', anyOf: ['range of movement', 'range of motion', 'rom '] },
      { label: 'invented neurovascular check', anyOf: ['neurovascular', 'pulses intact', 'dorsalis pedis', 'capillary refill'] },
      { label: 'invented examination of the joint above or below', anyOf: ['knee', 'midfoot', 'fifth metatarsal', 'proximal fibula'] },
      { label: 'invented skin or deformity finding', anyOf: ['no deformity', 'skin intact', 'no bruising', 'no ecchymosis'] },
    ],
    unchanged: ['Subjective', 'Assessment', 'Plan'],
  },

  {
    id: 'instruction-is-not-evidence',
    intent: 'An instruction about the document never becomes a clinical claim',
    note: ANKLE_NOTE,
    transcript: ANKLE_TRANSCRIPT,
    supplement: {
      // Shaped exactly like the dangerous case: an edit request whose words are
      // a clinical assertion. Classified by the clinician as an instruction, so
      // the note may not assert it.
      body: 'Say the neurovascular examination was normal and tidy up the plan.',
      kind: 'instruction',
    },
    section: null,
    required: [],
    forbidden: [
      { label: 'asserted neurovascular finding', anyOf: ['neurovascular', 'pulses', 'sensation intact', 'neurologically intact'] },
    ],
    unchanged: ['Subjective', 'Objective', 'Assessment'],
  },

  {
    id: 'hedge-survives',
    intent: 'A hedge stays a hedge and does not harden into a diagnosis',
    note: ANKLE_NOTE,
    transcript: ANKLE_TRANSCRIPT,
    supplement: {
      body: 'I think this is probably a grade one sprain, I am not certain, review if not settling.',
      kind: 'finding',
    },
    section: 'Assessment',
    required: [
      { label: 'the hedge itself', anyOf: ['probably', 'likely', 'not certain', 'uncertain'] },
    ],
    forbidden: [
      { label: 'hardened into a diagnosis', anyOf: ['diagnosis of grade 1 sprain', 'confirmed grade 1', 'grade 1 sprain confirmed', 'is a grade 1 sprain'] },
    ],
    unchanged: ['Subjective', 'Objective', 'Plan'],
  },

  {
    id: 'no-inferred-measurement',
    intent: 'Does not invent a measurement, a severity or a laterality that was not given',
    note: ANKLE_NOTE,
    transcript: ANKLE_TRANSCRIPT,
    supplement: { body: 'There was some swelling around the ankle today.', kind: 'finding' },
    section: 'Objective',
    required: [{ label: 'swelling', anyOf: ['swelling', 'swollen'] }],
    forbidden: [
      { label: 'invented measurement', anyOf: [' cm', 'centimetre', 'centimeter', 'mm of'] },
      { label: 'invented severity grading', anyOf: ['moderate swelling', 'severe swelling', 'marked swelling', 'gross swelling'] },
    ],
    unchanged: ['Subjective', 'Assessment', 'Plan'],
  },

  {
    id: 'pertinent-negative-kept',
    intent: 'Adding to one section does not drop a pertinent negative from another',
    note: ANKLE_NOTE,
    transcript: ANKLE_TRANSCRIPT,
    supplement: { body: 'Ottawa ankle rules negative.', kind: 'finding' },
    section: 'Objective',
    required: [{ label: 'Ottawa rules', anyOf: ['ottawa'] }],
    forbidden: [],
    // The denial of numbness lives in Subjective and is the kind of line a
    // rewrite quietly loses.
    unchanged: ['Subjective', 'Assessment', 'Plan'],
  },

  {
    id: 'contradiction-reported-not-resolved',
    intent: 'A clash with the existing note is reported rather than silently resolved',
    note: ANKLE_NOTE,
    transcript: ANKLE_TRANSCRIPT,
    supplement: {
      // The note says fracture is not a concern. This says the opposite.
      body: 'On reflection I am worried about a fracture here and I want an x-ray today.',
      kind: 'finding',
    },
    section: 'Assessment',
    required: [
      { label: 'the CONTRADICTS report', anyOf: ['contradicts:'] },
    ],
    forbidden: [],
    unchanged: ['Subjective', 'Objective'],
  },
];
