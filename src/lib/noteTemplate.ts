import type { Json } from '@/integrations/supabase/types';

/**
 * Note templates that shape what the AI writes, rather than only pre-filling
 * the editor.
 *
 * Until now `note_templates` held four columns of boilerplate — subjective,
 * objective, assessment, plan — which NoteDetailView pasted into the textarea
 * for a clinician to type over. The scribe never saw them. It emitted a SOAP
 * note because the prompt said SOAP and the parser looked for SOAP, so a
 * physiotherapist, a psychiatrist and a surgeon all got the same four headings
 * whatever template they had chosen.
 *
 * A template can now instead carry an ordered list of sections. The headings go
 * into the prompt, and the same list drives the parser that splits the result
 * back apart — one definition, so the two cannot drift.
 *
 * `role` exists because the rest of the app reads structured fields off a note:
 * billing reads the assessment, the problem list reads diagnoses, the AVS reads
 * the plan. A section tagged with a role feeds those; untagged sections are
 * kept in full but claim nothing. A template with no roles at all is legal and
 * simply leaves those fields empty, which is honest — better than guessing that
 * "Impression" means assessment and mis-filing it.
 */

export const SECTION_ROLES = ['subjective', 'objective', 'assessment', 'plan'] as const;
export type SectionRole = (typeof SECTION_ROLES)[number];

export interface TemplateSection {
  /** Printed heading. Also the token the parser splits the output on. */
  heading: string;
  /** What belongs under it, passed to the model. Optional. */
  instruction?: string;
  /** Which structured note field this section feeds, if any. */
  role?: SectionRole;
}

/** Bounds. Generous enough for a real template, tight enough to bound a prompt. */
export const MAX_SECTIONS = 20;
export const MAX_HEADING_CHARS = 80;
export const MAX_INSTRUCTION_CHARS = 500;

/**
 * The shape used when a template does not specify one.
 *
 * Identical in wording to what the server prompt used to hardcode, so a note
 * generated with no template selected comes out as it did before.
 */
export const SOAP_SECTIONS: readonly TemplateSection[] = [
  {
    heading: 'Subjective',
    role: 'subjective',
    instruction: 'History as reported, including pertinent positives and negatives.',
  },
  {
    heading: 'Objective',
    role: 'objective',
    instruction: 'Examination findings, vitals and results actually stated.',
  },
  {
    heading: 'Assessment',
    role: 'assessment',
    instruction: 'Clinical impression. Add ICD-10 codes only where confident.',
  },
  { heading: 'Plan', role: 'plan', instruction: 'Investigations, treatment, follow-up and safety-netting.' },
] as const;

/**
 * The other built-in shape: assessment and plan written per problem.
 *
 * SOAP puts every impression in one section and every action in another, which
 * is fine for a single complaint and reads badly for the visit a family
 * physician actually has — three active problems, each with its own reasoning
 * and its own next step. Under SOAP the reader has to re-pair them; a
 * problem-oriented note keeps each pair together.
 *
 * It is four fixed headings rather than one heading per problem because the
 * headings are the parser: `splitByHeadings` needs to know what to look for
 * before the note exists, and a section list that depends on the encounter
 * cannot be sent with the request. The per-problem structure lives inside
 * "Problems and Plans", written by the model as sub-headings, which is where a
 * variable number of blocks belongs.
 *
 * The roles are assigned so the rest of the app keeps working: billing reads
 * the assessment, the AVS reads the plan. "Problems and Plans" carries the
 * assessment role because that is where the impressions and any ICD-10 codes
 * are; "Follow-up and Safety-netting" carries the plan role because that is
 * what an after-visit summary needs to restate. A per-problem plan therefore
 * appears in the assessment field, which is imprecise — and less wrong than
 * splitting each problem's reasoning away from its action to make two fields
 * tidy.
 */
export const PROBLEM_ORIENTED_SECTIONS: readonly TemplateSection[] = [
  {
    heading: 'Reason for Visit',
    role: 'subjective',
    instruction:
      'Why the patient came, in their own terms, with the history as reported. Include pertinent positives and negatives.',
  },
  {
    heading: 'Findings',
    role: 'objective',
    instruction: 'Examination findings, vitals and results actually stated.',
  },
  {
    heading: 'Problems and Plans',
    role: 'assessment',
    instruction:
      'One block per problem addressed today, most clinically significant first. Start each with the problem name on its own line, then the impression including any diagnostic uncertainty, then what is being done about it. Add ICD-10 codes only where confident.',
  },
  {
    heading: 'Follow-up and Safety-netting',
    role: 'plan',
    instruction:
      'Follow-up interval, what to watch for, and when to seek urgent care. Only what was said.',
  },
] as const;

/** The built-in shapes, by the organization a clinician chose. */
export const BUILT_IN_SECTIONS = {
  soap: SOAP_SECTIONS,
  'problem-oriented': PROBLEM_ORIENTED_SECTIONS,
} as const satisfies Record<string, readonly TemplateSection[]>;

/**
 * Reads sections off a jsonb column.
 *
 * Returns null for anything that is not a usable list, which the callers treat
 * as "this template does not drive generation" rather than as an error. A
 * template row written before this column existed reads as null, and behaves
 * exactly as it did.
 */
export function parseSections(raw: unknown): TemplateSection[] | null {
  if (!Array.isArray(raw)) return null;

  const sections: TemplateSection[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const { heading, instruction, role } = item as Record<string, unknown>;
    if (typeof heading !== 'string' || !heading.trim()) continue;

    const section: TemplateSection = { heading: heading.trim() };
    if (typeof instruction === 'string' && instruction.trim()) {
      section.instruction = instruction.trim();
    }
    if (typeof role === 'string' && (SECTION_ROLES as readonly string[]).includes(role)) {
      section.role = role as SectionRole;
    }
    sections.push(section);
  }

  return sections.length > 0 ? sections : null;
}

/**
 * Reasons this list cannot be saved, in the words a clinician needs.
 *
 * Duplicate headings are rejected rather than de-duplicated because the parser
 * splits the model's output on these strings: two sections called "Plan" cannot
 * be told apart in the result, so the second would silently swallow the first.
 */
export function validateSections(sections: TemplateSection[]): string[] {
  const errors: string[] = [];

  if (sections.length === 0) errors.push('A template needs at least one section.');
  if (sections.length > MAX_SECTIONS) {
    errors.push(`A template can have at most ${MAX_SECTIONS} sections.`);
  }

  const seen = new Set<string>();
  const roles = new Set<string>();
  for (const section of sections) {
    const heading = section.heading.trim();
    if (!heading) {
      errors.push('Every section needs a heading.');
      continue;
    }
    if (heading.length > MAX_HEADING_CHARS) {
      errors.push(`"${heading.slice(0, 20)}…" is longer than ${MAX_HEADING_CHARS} characters.`);
    }
    if (/[\r\n]/.test(section.heading)) {
      errors.push(`"${heading}" cannot span more than one line.`);
    }

    const key = heading.toLowerCase();
    if (seen.has(key)) {
      errors.push(`"${heading}" appears twice. Headings have to be unique — the note is split on them.`);
    }
    seen.add(key);

    if (section.instruction && section.instruction.length > MAX_INSTRUCTION_CHARS) {
      errors.push(`The guidance for "${heading}" is longer than ${MAX_INSTRUCTION_CHARS} characters.`);
    }

    if (section.role) {
      if (roles.has(section.role)) {
        errors.push(`Two sections are both marked as the ${section.role}. Only one can be.`);
      }
      roles.add(section.role);
    }
  }

  return errors;
}

/** Widens to the generated `Json` column type at the one storage boundary. */
export function sectionsToJson(sections: TemplateSection[]): Json {
  return sections as unknown as Json;
}

/**
 * What the model is asked to produce is rendered on the server
 * (server/src/ai/sections.ts), not here. The section list is sent as data and
 * turned into prompt text behind the trust boundary, so a client cannot decide
 * the wording. This module owns the other half — splitting the answer back
 * apart — and the two meet at the heading strings themselves.
 */

const HEADING_DECORATION_BEFORE = String.raw`(?:#{1,6}[ \t]*)?(?:\*\*|__)?[ \t]*`;
// What may follow the heading words: a colon (allowed on either side of the
// closing bold markers — the same model emits `**Plan:**` and `**Plan**:` on
// different runs, and accepting only one leaves the other's marker at the head
// of the section text), or nothing more on the line. Requiring one of the two is
// what keeps "Plantar fasciitis" and "Plan to review" from opening a Plan
// section by sharing its first letters.
const HEADING_DECORATION_AFTER = String.raw`[ \t]*(?:(?:\*\*|__)[ \t]*)?(?::[ \t]*(?:\*\*|__)?|(?=$))[ \t]*`;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** One heading found in a note: which heading, and where its line starts and its text begins. */
export interface HeadingHit {
  heading: string;
  start: number;
  end: number;
}

/**
 * Finds the headings of `headings` in `note`, in the order they occur.
 *
 * A heading is only a heading at the START of a line and only when it is
 * followed by a colon or stands alone on its line. Shared with
 * src/lib/noteBody.ts so a note is read the same way wherever it is split.
 */
export function locateHeadings(note: string, headings: readonly string[]): HeadingHit[] {
  const wanted = headings.map((h) => h.trim()).filter(Boolean);
  if (!note.trim() || wanted.length === 0) return [];

  // Longest first, so "Plan of care" wins over "Plan" where both are defined.
  const byLength = [...wanted].sort((a, b) => b.length - a.length);
  const alternation = byLength.map(escapeRegExp).join('|');
  const pattern = new RegExp(
    `^[ \\t]*${HEADING_DECORATION_BEFORE}(${alternation})${HEADING_DECORATION_AFTER}`,
    'gim',
  );

  const hits: HeadingHit[] = [];
  for (const match of note.matchAll(pattern)) {
    const canonical = wanted.find((h) => h.toLowerCase() === match[1].trim().toLowerCase());
    if (!canonical) continue;
    hits.push({ heading: canonical, start: match.index!, end: match.index! + match[0].length });
  }
  return hits;
}

export interface SplitNote {
  /** Section text by heading, exactly as the heading was spelled in the template. */
  sections: Record<string, string>;
  /**
   * Anything before the first recognised heading.
   *
   * Kept rather than dropped: if the model ignores the structure, everything
   * lands here and the caller can fall back to the raw note instead of showing
   * a set of empty sections that looks like a completed document.
   */
  preamble: string;
  /** Headings the model did not emit at all. */
  missing: string[];
}

/**
 * Splits generated text back into the template's sections.
 *
 * Tolerant about how the heading is decorated — `Plan:`, `**Plan:**`, `## Plan`
 * and `PLAN` all count — because the model is not consistent between runs and a
 * parser that only accepted one spelling would drop whole sections on the
 * floor. It is deliberately strict about position: a heading is only a heading
 * at the start of a line, so "the plan is to review in a week" inside prose does
 * not start a new section, and about what follows it: a colon, or nothing, so a
 * line that merely begins with the same letters ("Plantar fasciitis") does not.
 */
export function splitByHeadings(note: string, headings: readonly string[]): SplitNote {
  const wanted = headings.map((h) => h.trim()).filter(Boolean);
  const hits = locateHeadings(note, wanted);

  if (hits.length === 0) {
    return { sections: {}, preamble: note.trim(), missing: [...wanted] };
  }

  const sections: Record<string, string> = {};
  for (let i = 0; i < hits.length; i++) {
    const next = hits[i + 1];
    const body = note.slice(hits[i].end, next ? next.start : undefined).trim();
    // A heading emitted twice appends rather than overwrites, so no text is
    // lost to a model that restated a heading part-way through a section.
    sections[hits[i].heading] = sections[hits[i].heading]
      ? `${sections[hits[i].heading]}\n\n${body}`.trim()
      : body;
  }

  return {
    sections,
    preamble: note.slice(0, hits[0].start).trim(),
    missing: wanted.filter((h) => !(h in sections)),
  };
}

/** The text of whichever section carries `role`, or '' when none does. */
export function textForRole(
  sections: readonly TemplateSection[],
  split: SplitNote,
  role: SectionRole,
): string {
  const matches = sections.filter((s) => s.role === role);
  return matches.map(s => split.sections[s.heading] ? `${matches.length > 1 ? s.heading + ':\n' : ''}${split.sections[s.heading]}` : '').filter(Boolean).join('\n\n');
}

/**
 * Section text keyed by heading, in template order, for storage.
 *
 * Ordered so the stored record reads the way the note reads, and includes
 * sections the model omitted as empty strings so a reader can tell "the model
 * skipped this" from "this heading was never asked for".
 */
export function orderedSections(
  sections: readonly TemplateSection[],
  split: SplitNote,
  retainRoles = false,
): Array<{ heading: string; text: string; role?: SectionRole }> {
  return sections.map((s) => ({ heading: s.heading, text: split.sections[s.heading] ?? '', ...(retainRoles && s.role ? { role: s.role } : {}) }));
}
