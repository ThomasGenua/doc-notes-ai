/**
 * Note-template sections, as the model is told about them.
 *
 * A note template can carry an ordered list of headings — "History",
 * "Observation", "Impression", "Management Plan" — instead of accepting the
 * SOAP shape the prompt used to hardcode. The client sends that list; this
 * module validates it and renders it into the user message.
 *
 * Rendering happens here rather than on the client because this is the trust
 * boundary. The client already controls the transcript, so a caller who wants
 * to write their own prompt can, but the section list is bounded here so a
 * malformed or oversized template cannot silently turn into a prompt nobody
 * intended. Parsing the model's answer back apart stays on the client, in
 * src/lib/noteTemplate.ts, which is the only other place these headings appear.
 */

export interface PromptSection {
  heading: string;
  instruction?: string;
}

export const MAX_SECTIONS = 20;
export const MAX_HEADING_CHARS = 80;
export const MAX_INSTRUCTION_CHARS = 500;

/**
 * Reads a section list off a request body.
 *
 * Returns null when the caller sent none, which means "use the default shape".
 * Anything present but unusable is a validation failure rather than a silent
 * fallback: a clinician who picked their own template and got a SOAP note back
 * would have no way to tell it had been ignored.
 */
export function readSections(raw: unknown): { sections: PromptSection[] | null; error: string | null } {
  if (raw === undefined || raw === null) return { sections: null, error: null };
  if (!Array.isArray(raw)) return { sections: null, error: 'sections must be an array' };
  if (raw.length === 0) return { sections: null, error: null };
  if (raw.length > MAX_SECTIONS) {
    return { sections: null, error: `a template can have at most ${MAX_SECTIONS} sections` };
  }

  const sections: PromptSection[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { sections: null, error: 'each section must be an object' };
    }
    const { heading, instruction } = item as Record<string, unknown>;

    if (typeof heading !== 'string' || !heading.trim()) {
      return { sections: null, error: 'each section needs a heading' };
    }
    const trimmed = heading.trim();
    if (trimmed.length > MAX_HEADING_CHARS) {
      return { sections: null, error: `a heading can be at most ${MAX_HEADING_CHARS} characters` };
    }
    if (/[\r\n]/.test(heading)) {
      return { sections: null, error: 'a heading cannot span more than one line' };
    }
    // The parser on the other side splits the answer on these strings, so two
    // sections sharing a heading cannot be told apart in the result.
    if (seen.has(trimmed.toLowerCase())) {
      return { sections: null, error: `duplicate heading: ${trimmed}` };
    }
    seen.add(trimmed.toLowerCase());

    const section: PromptSection = { heading: trimmed };
    if (typeof instruction === 'string' && instruction.trim()) {
      if (instruction.length > MAX_INSTRUCTION_CHARS) {
        return {
          sections: null,
          error: `guidance for "${trimmed}" is longer than ${MAX_INSTRUCTION_CHARS} characters`,
        };
      }
      section.instruction = instruction.trim();
    }
    sections.push(section);
  }

  return { sections, error: null };
}

/** The shape used when a request carries no template. Matches SOAP_SECTIONS on the client. */
export const SOAP_SECTIONS: readonly PromptSection[] = [
  { heading: 'Subjective', instruction: 'History as reported, including pertinent positives and negatives.' },
  { heading: 'Objective', instruction: 'Examination findings, vitals and results actually stated.' },
  { heading: 'Assessment', instruction: 'Clinical impression. Add ICD-10 codes only where confident.' },
  { heading: 'Plan', instruction: 'Investigations, treatment, follow-up and safety-netting.' },
] as const;

/**
 * Renders the section list into the instruction block of a user message.
 *
 * The heading is repeated verbatim, on its own line, because that exact string
 * is what the client's parser then looks for. "Not documented" is required
 * rather than allowing an omitted heading: a section that is absent from the
 * output is indistinguishable from one the parser failed to find, and the two
 * need different responses.
 */
export function sectionsToPrompt(sections: readonly PromptSection[]): string {
  const lines = sections.map((section, i) => {
    const instruction = section.instruction ? ` — ${section.instruction}` : '';
    return `${i + 1}. ${section.heading}${instruction}`;
  });

  return [
    'Use exactly these sections, in this order, each introduced by its heading followed by a colon on its own line:',
    ...lines,
    '',
    'Do not add, rename, merge or reorder sections. If nothing in the transcript belongs under a heading, keep the heading and write "Not documented".',
  ].join('\n');
}

/**
 * Restricting a refinement to one section.
 *
 * Whole-note refinement works, and is blunt: "tighten the plan" sends the whole
 * note and gets a whole note back, and the diff shows the history reworded too
 * because the model saw no reason not to. A clinician who has already reviewed
 * and accepted the rest of the note then has to review it again.
 *
 * The scope is a heading, and the whole note still goes to the model — cutting
 * one section out and sending it alone would strip the context that makes the
 * revision safe, and the model would have no way to avoid contradicting a
 * section it cannot see. What changes is the instruction: revise this one,
 * return the rest unchanged.
 *
 * That is a request, not a guarantee, and it is not treated as one. The client
 * compares the returned sections against the original and names any others that
 * moved, in the diff, before the clinician applies it.
 */
export function readScope(
  raw: unknown,
  sections: readonly PromptSection[] | null,
): { scope: string | null; error: string | null } {
  if (raw === undefined || raw === null || raw === '') return { scope: null, error: null };
  if (typeof raw !== 'string') return { scope: null, error: 'section must be a heading' };

  const wanted = raw.trim();
  if (!wanted) return { scope: null, error: null };

  // Checked against the section list the same request carried, so a scope
  // cannot name a heading the note was never written to have. Without this the
  // instruction would ask for a section that does not exist and the model would
  // invent one.
  const known = (sections ?? SOAP_SECTIONS).some(
    (section) => section.heading.toLowerCase() === wanted.toLowerCase(),
  );
  if (!known) return { scope: null, error: `no section titled "${wanted}" in this note` };

  return { scope: wanted, error: null };
}

/** The scope block for a refinement's user message, or '' for a whole-note revision. */
export function scopeToPrompt(scope: string | null): string {
  if (!scope) return '';
  return (
    `\n\nRevise only the section titled "${scope}".\n` +
    'Return the complete note. Every other section must come back exactly as it was given to you, ' +
    'character for character, including its heading. Do not reword, reformat, reorder or renumber them.'
  );
}

/** Reads and renders in one step, for a `buildUserMessage`. */
export function scopeSpec(body: Record<string, unknown>): string {
  const { sections } = readSections(body.sections);
  return scopeToPrompt(readScope(body.section, sections).scope);
}

/** Rejects an unknown scope before anything is sent. */
export function validateScopeBody(body: Record<string, unknown>): string | null {
  const { sections, error } = readSections(body.sections);
  if (error) return error;
  return readScope(body.section, sections).error;
}
