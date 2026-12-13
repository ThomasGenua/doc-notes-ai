/**
 * House style, as the model is told about it.
 *
 * A clinician can ask for shorter notes, or for bullets, or for a
 * problem-oriented shape. Each of those is a request to change how a note
 * reads. None of them is a request to change what it says, and a model given
 * "be brief" will drop a dose to comply if nothing stops it — which is the
 * whole risk this module exists to bound.
 *
 * So every style instruction is emitted with the preservation clause attached,
 * in the same block, never separately. The clause names the categories that go
 * missing first — measurements, medication details, negatives, hedges — because
 * "keep the clinical content" is not an instruction a model can act on, and
 * "keep every dose, route and frequency" is. And it resolves the conflict
 * explicitly in one direction: if a fact will not fit the requested length,
 * keep the fact and run long. A note that is the wrong length is a preference
 * not met. A note missing a dose is a clinical record that is wrong.
 *
 * Rendered here rather than on the client for the same reason sections are: the
 * client chooses, the server words it. A caller cannot send its own style text.
 *
 * Whether any of this actually holds is not something this file can assert.
 * `npm run eval:style` runs the note evals again at each style and reports what
 * recall and fabrication did; that is the measurement, and it needs a real
 * gateway.
 */

export const NOTE_LENGTHS = ['brief', 'standard', 'detailed'] as const;
export type NoteLength = (typeof NOTE_LENGTHS)[number];

export const NOTE_FORMATS = ['mixed', 'bullets', 'prose'] as const;
export type NoteFormat = (typeof NOTE_FORMATS)[number];

export interface NoteStyle {
  length: NoteLength;
  format: NoteFormat;
}

/** Neutral. Renders to nothing, so an unstyled request is what it always was. */
export const DEFAULT_NOTE_STYLE: NoteStyle = { length: 'standard', format: 'mixed' };

const LENGTH_INSTRUCTIONS: Record<NoteLength, string | null> = {
  // Named as a compression of language, not of content — the distinction the
  // preservation clause then spells out.
  brief: 'Write tightly. Drop narrative connective text, repetition, and any restatement of what the patient said back to them. Keep sentences short.',
  standard: null,
  detailed:
    'Write fully. Include the reasoning the clinician stated aloud, the negatives they explicitly asked about, and the context they gave for decisions.',
};

const FORMAT_INSTRUCTIONS: Record<NoteFormat, string | null> = {
  mixed: null,
  bullets:
    'Write every section as short bullet points, one clinical item per bullet, rather than paragraphs.',
  prose: 'Write every section as continuous prose in complete sentences, rather than bullet points.',
};

/**
 * The clause that travels with any style instruction.
 *
 * Exported so the eval report can print the exact text it measured, and so a
 * test can assert it is present whenever a style is.
 */
export const PRESERVATION_CLAUSE = [
  'These are presentation preferences. They do not change what the note must contain.',
  'Whatever the style, keep every one of these that the source supports:',
  '- every symptom, finding, measurement and vital sign',
  '- every medication by name, with its dose, route and frequency',
  '- every allergy',
  '- every pertinent negative, including anything explicitly denied or ruled out',
  '- every expression of uncertainty, and the words that carry it — "likely", "possible", "cannot exclude", "pending"',
  '- who said what, where the note distinguishes reported history from examination',
  'If a fact will not fit the requested length or format, keep the fact and exceed the preference.',
].join('\n');

/**
 * Reads a style off a request body.
 *
 * Absent fields mean neutral; a present but unknown value is a validation
 * failure rather than a silent fallback. A clinician who set "brief" and got a
 * standard-length note back would have nothing in the result telling them the
 * setting had been ignored — the same reasoning as `readSections`.
 */
export function readStyle(body: Record<string, unknown>): {
  style: NoteStyle;
  error: string | null;
} {
  const style: NoteStyle = { ...DEFAULT_NOTE_STYLE };

  const length = body.noteLength;
  if (length !== undefined && length !== null) {
    if (typeof length !== 'string' || !(NOTE_LENGTHS as readonly string[]).includes(length)) {
      return { style, error: `noteLength must be one of: ${NOTE_LENGTHS.join(', ')}` };
    }
    style.length = length as NoteLength;
  }

  const format = body.noteFormat;
  if (format !== undefined && format !== null) {
    if (typeof format !== 'string' || !(NOTE_FORMATS as readonly string[]).includes(format)) {
      return { style, error: `noteFormat must be one of: ${NOTE_FORMATS.join(', ')}` };
    }
    style.format = format as NoteFormat;
  }

  return { style, error: null };
}

/** True when this style would add nothing to a prompt. */
export function isDefaultStyle(style: NoteStyle): boolean {
  return style.length === DEFAULT_NOTE_STYLE.length && style.format === DEFAULT_NOTE_STYLE.format;
}

/**
 * The style block for a user message, or '' when nothing was asked for.
 *
 * Leading newlines are part of the returned string so callers concatenate it
 * without deciding on spacing, matching `languageSpec`.
 */
export function styleToPrompt(style: NoteStyle): string {
  const instructions = [LENGTH_INSTRUCTIONS[style.length], FORMAT_INSTRUCTIONS[style.format]].filter(
    (line): line is string => Boolean(line),
  );

  if (instructions.length === 0) return '';

  return `\n\nHow to write it:\n${instructions.map((line) => `- ${line}`).join('\n')}\n\n${PRESERVATION_CLAUSE}`;
}

/** Reads and renders in one step, for a `buildUserMessage`. */
export function styleSpec(body: Record<string, unknown>): string {
  return styleToPrompt(readStyle(body).style);
}

/** Rejects an unknown style before anything is sent. */
export function validateStyleBody(body: Record<string, unknown>): string | null {
  return readStyle(body).error;
}

/** Approved closed rules, sharing house style's clinical preservation clause. */
export function documentationRulesToPrompt(rules: readonly string[]): string {
  const instructions: string[] = [];
  if (rules.includes('bullets')) instructions.push(FORMAT_INSTRUCTIONS.bullets!);
  else if (rules.includes('prose')) instructions.push(FORMAT_INSTRUCTIONS.prose!);
  if (rules.includes('expand-vitals')) instructions.push('In English notes, write blood pressure, heart rate and respiratory rate in full instead of BP, HR and RR, only when those abbreviations unambiguously mean those vital signs. Preserve the measurement and units exactly. Do not expand ambiguous abbreviations.');
  if (rules.includes('numbered-plan')) instructions.push('Format items in the Plan section as a numbered list (1., 2., 3.), keeping every documented medication, dose, test and follow-up interval intact.');
  if (rules.includes('uppercase-headings')) instructions.push('Use uppercase letters only for the existing section headings. Preserve the heading words, order, and all clinical text, units and case-sensitive abbreviations.');
  if (rules.includes('space-sections')) instructions.push('Separate existing sections with a blank line. Keep all text within its original section.');
  if (rules.includes('concise-vitals-line')) instructions.push('Summarize documented vital signs on a single concise line in the Objective/Examination section, preserving every stated measurement and unit verbatim.');
  if (!instructions.length) return '';
  return '\n\nClinician-approved presentation for this section structure and language (takes precedence over the general presentation format):\n' +
    instructions.map(line => '- ' + line).join('\n') + '\n\n' + PRESERVATION_CLAUSE;
}
