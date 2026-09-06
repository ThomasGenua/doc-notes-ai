/**
 * One synthetic encounter for walking through post-visit dictation.
 *
 * Written to exercise the case the feature exists for and the cases it has to
 * refuse, in a single consultation a clinician can read in under a minute.
 *
 * Entirely invented. No patient, no clinician, no clinic.
 *
 * THE ENCOUNTER: an ankle injury where the clinician examined the joint but
 * narrated almost none of it — which is the ordinary way an examination goes
 * when the doctor is looking at the ankle rather than talking about it. The
 * transcript therefore supports a history and a plan and is thin on findings,
 * exactly the shape that leaves a note needing a supplement afterwards.
 *
 * Deliberately included, and each one is a test:
 *
 *   - The transcript records "I'll have a proper look at it now" and then
 *     nothing. The examination happened; the note cannot say what it found.
 *     This is the addition the feature is for.
 *   - The clinician says the ankle is "probably just a sprain" — a hedge that
 *     must survive into the note and must not harden into a diagnosis.
 *   - Ibuprofen is discussed with a dose and a frequency, so a supplement that
 *     touches the plan can be checked for dropping them.
 *   - The patient denies numbness, which is a pertinent negative a "brief"
 *     rewrite is tempted to lose.
 *   - The transcript never mentions the knee. A supplement about the knee is
 *     new information, not something the model may infer.
 */

export const DICTATION_PREVIEW_TRANSCRIPT = `
clinician come in what have you done to yourself
patient i went over on my ankle playing five a side on saturday
clinician which one
patient the right one it swelled up straight away
clinician could you carry on playing
patient no i had to stop i could put weight on it afterwards but it was sore
clinician any numbness or pins and needles in the foot
patient no nothing like that
clinician okay i'll have a proper look at it now
patient okay
clinician right well it's probably just a sprain i'm not worried about a fracture from what i can see
patient do i need an x-ray
clinician i don't think so no not with what i'm finding today
patient what should i do with it
clinician keep moving it gently ice it for the first couple of days and take ibuprofen four hundred milligrams three times a day with food if you need it
patient okay
clinician if it's not settling in two weeks or if you can't weight bear at all come back and we'll think again
`.trim();

/**
 * The note a scribe would produce from that transcript.
 *
 * Note what the Objective section says. "Not documented" is the prompt
 * complying — the examination was not narrated, so there is nothing to write —
 * and it is the hole the dictation fills.
 */
export const DICTATION_PREVIEW_NOTE = `Subjective:
Inversion injury to the right ankle on Saturday during five-a-side. Immediate swelling. Unable to continue playing; able to weight-bear afterwards though sore. Denies numbness or paraesthesia in the foot.

Objective:
Not documented.

Assessment:
Likely ankle sprain. No clinical concern for fracture on today's assessment.

Plan:
Gentle mobilisation. Ice for the first 48 hours. Ibuprofen 400 mg three times daily with food as required. Review in two weeks if not settling, or sooner if unable to weight-bear.`;

/** What a clinician would dictate afterwards. A clinical fact, not an instruction. */
export const DICTATION_PREVIEW_SUPPLEMENT =
  'On examination there was swelling and tenderness over the lateral malleolus. ' +
  'No bony tenderness over the posterior edge of either malleolus and no midfoot tenderness. ' +
  'She could weight bear four steps in the room. Ottawa ankle rules negative.';

/** Shown above the walkthrough so nobody mistakes it for a real consultation. */
export const DICTATION_PREVIEW_CAPTION =
  'A fixed, invented encounter — no patient is involved and nothing is saved to a chart. The examination was never narrated, so the note says "Not documented" under Objective; the dictation below is what a clinician would add afterwards.';
