/**
 * Post-visit clinician dictation, as the model is told about it.
 *
 * A clinician adds something to a draft note after the patient has left: the
 * examination they did not narrate, the result that arrived later. The note is
 * already written and already reviewed in part, so this is not a regeneration —
 * it is an insertion into one section, and everything else must come back
 * exactly as it went in.
 *
 * TWO KINDS, AND THEY ARE NOT INTERCHANGEABLE
 *
 * `finding`     — a clinical fact. It is source material, on the same footing
 *                 as the transcript, and it is what the note may now assert.
 * `instruction` — a request about the document. It says how to write, never
 *                 what is true, and nothing in it may become a clinical claim.
 *
 * The distinction is enforced in the wording rather than assumed. Told only
 * "here is some dictation", a model handed "say the chest was clear" will write
 * that the chest was clear, and the note then asserts a finding whose only
 * evidence is the request to assert it.
 *
 * THE RULE THIS FILE MOSTLY EXISTS TO CARRY
 *
 * A dictated examination invites completion. "Swelling over the lateral
 * malleolus" sits in a shape the model knows how to finish — range of movement,
 * neurovascular status, the joint above and below — and every one of those
 * would be a normal finding nobody examined. That is the specific way this
 * feature could put fiction into a chart, so it is stated at the top of the
 * prompt and repeated against the section boundary.
 */

export const SUPPLEMENT_KINDS = ['finding', 'instruction'] as const;
export type SupplementKind = (typeof SUPPLEMENT_KINDS)[number];

export const MAX_SUPPLEMENT_CHARS = 4000;

export interface Supplement {
  body: string;
  kind: SupplementKind;
}

/** Reads the dictation off a request body. */
export function readSupplement(body: Record<string, unknown>): {
  supplement: Supplement | null;
  error: string | null;
} {
  const raw = body.supplement;
  if (raw === undefined || raw === null) {
    return { supplement: null, error: 'a supplement is required' };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { supplement: null, error: 'supplement must be an object' };
  }

  const { body: text, kind } = raw as Record<string, unknown>;
  if (typeof text !== 'string' || !text.trim()) {
    return { supplement: null, error: 'the supplement has no text' };
  }
  if (text.length > MAX_SUPPLEMENT_CHARS) {
    return {
      supplement: null,
      error: `a supplement can be at most ${MAX_SUPPLEMENT_CHARS} characters`,
    };
  }
  // No default. Which of the two this is decides whether its content may become
  // a clinical claim, and guessing it here would move that decision away from
  // the clinician who dictated it.
  if (typeof kind !== 'string' || !(SUPPLEMENT_KINDS as readonly string[]).includes(kind)) {
    return { supplement: null, error: `supplement.kind must be one of: ${SUPPLEMENT_KINDS.join(', ')}` };
  }

  return { supplement: { body: text.trim(), kind: kind as SupplementKind }, error: null };
}

/**
 * The clause forbidding invention, kept separate so a test can assert it is
 * present on every path rather than trusting the prompt to have kept it.
 */
export const NO_INVENTION_CLAUSE = [
  'Write only what the clinician actually dictated.',
  'Do not add normal findings they did not mention. If they described one part of an examination, do not complete the rest of it — an unexamined joint, an unrecorded range of movement and an unchecked pulse are not normal, they are absent.',
  'Do not infer a diagnosis, a severity, a laterality or a measurement they did not give.',
  'Keep their hedges as hedges: "probably", "likely" and "I am not worried about" stay exactly that and never become a settled finding.',
].join('\n');

/** The block describing a dictation and what may be done with it. */
export function supplementToPrompt(supplement: Supplement, section: string | null): string {
  const where = section
    ? `Put it in the section titled "${section}".`
    : 'Put it where it belongs in the existing structure.';

  const nature =
    supplement.kind === 'finding'
      ? [
          'The clinician has dictated additional CLINICAL FINDINGS after the visit.',
          'Treat this as source material, on the same footing as the transcript: the note may now state what it says.',
          where,
        ].join('\n')
      : [
          'The clinician has dictated an INSTRUCTION about how the note is written.',
          'It tells you how to write, never what is true. Nothing in it is a clinical fact and nothing in it may become a claim in the note — if it asserts something clinical, that is not a source, and you must not write it as one.',
          where,
        ].join('\n');

  return [
    nature,
    '',
    'What the clinician said:',
    supplement.body,
    '',
    NO_INVENTION_CLAUSE,
    '',
    // Repeated against the boundary rather than stated once: the section
    // constraint and the invention constraint fail together, because the way a
    // model overruns a section is by filling in what it thinks belongs there.
    'Return the complete note. Every section other than the one you are adding to must come back exactly as it was given to you, character for character, including its heading.',
    'If what was dictated disagrees with something the note already says, do not silently resolve it: make the addition, and add a final line starting "CONTRADICTS:" naming both sides so the clinician can decide.',
  ].join('\n');
}

/** Rejects a malformed dictation before anything is sent. */
export function validateSupplementBody(body: Record<string, unknown>): string | null {
  return readSupplement(body).error;
}
