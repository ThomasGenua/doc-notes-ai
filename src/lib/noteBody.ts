import {
  BUILT_IN_SECTIONS,
  locateHeadings,
  parseSections,
  type SectionRole,
} from '@/lib/noteTemplate';

/**
 * A note's text, read the way the clinician left it.
 *
 * `patient_notes.diagnosis` and `treatment_plan` are filled ONCE, when the
 * scribe attaches the AI draft, and never again: editing the note changes
 * `notes` and nothing else. They are also part of the signed content hash, so
 * the stored values cannot be corrected afterwards. Anything that reads them as
 * "the assessment" or "the plan" therefore reports the AI's first attempt, not
 * what the clinician reviewed and signed.
 *
 * The reviewed assessment and plan are IN the note body, under their headings.
 * This module finds them there. Readers use it instead of the frozen columns;
 * the columns themselves are left exactly as stored.
 *
 * A twin of this logic lives in server/src/clinical/note-body.ts for the two
 * server readers (the visit packet and the briefs). The two are tested against
 * the same cases so they cannot drift.
 */

/**
 * The two built-in shapes' headings: what is recognised in a note that carries
 * none of its own.
 */
export const BUILT_IN_NOTE_HEADINGS: readonly string[] = [
  ...BUILT_IN_SECTIONS.soap.map((s) => s.heading),
  ...BUILT_IN_SECTIONS['problem-oriented'].map((s) => s.heading),
];

/**
 * Headings custom templates commonly reuse. Tried only when none of the built-in
 * ones is present: inside a SOAP note "Impression: URTI" under Assessment or
 * "Examination: normal" under Objective is a line of that section, and splitting
 * there would empty the section that owns it.
 */
export const COMMON_NOTE_HEADINGS: readonly string[] = ['History', 'Examination', 'Impression', 'Management Plan'];

/** Everything recognised without stored headings, in the order it is tried. */
export const GENERIC_NOTE_HEADINGS: readonly string[] = [...BUILT_IN_NOTE_HEADINGS, ...COMMON_NOTE_HEADINGS];

/**
 * The role of a heading the app itself defined.
 *
 * Only built-in headings carry one. A custom template's "Impression" is not
 * filed as the assessment because it sounds like one (see the note on `role` in
 * noteTemplate.ts): a wrong guess ends up on a patient handout as a diagnosis.
 */
const BUILT_IN_ROLE_BY_HEADING = new Map<string, SectionRole>(
  [...BUILT_IN_SECTIONS.soap, ...BUILT_IN_SECTIONS['problem-oriented']]
    .filter((s) => s.role)
    .map((s) => [s.heading.toLowerCase(), s.role!] as const),
);

export interface NoteBodySection {
  /** The heading as the note (or its template) spells it. */
  heading: string;
  text: string;
  /** Explicit stored role, or the legacy role of a built-in heading. Never guessed from wording. */
  role: SectionRole | null;
}

export interface NoteBody {
  /** Text before the first heading — or the whole note when no heading was recognised. */
  preamble: string;
  /** In the order they occur; a heading written twice appears twice. */
  sections: NoteBodySection[];
  /** True when at least one heading was recognised. */
  structured: boolean;
}

/**
 * Splits the note body at its own headings.
 *
 * `storedSections` is `patient_notes.sections` when the note has one: its
 * HEADINGS are used to split the current text (never its text, which is the
 * AI's first attempt). Without stored headings, or when none of them appear in
 * the text any more, the built-in shapes' headings are tried, then the common
 * custom ones, and failing all of those the whole text comes back as the
 * preamble. Nothing is ever dropped: every character outside
 * a heading line lands in the preamble or in the section above it.
 */
export function splitNoteBody(notes: string | null | undefined, storedSections?: unknown): NoteBody {
  const text = (notes ?? '').replace(/\r\n?/g, '\n');
  const stored = parseSections(storedSections) ?? [];

  let hits = stored.length > 0 ? locateHeadings(text, stored.map((s) => s.heading)) : [];
  if (hits.length === 0) hits = locateHeadings(text, BUILT_IN_NOTE_HEADINGS);
  if (hits.length === 0) hits = locateHeadings(text, COMMON_NOTE_HEADINGS);
  if (hits.length === 0) return { preamble: text.trim(), sections: [], structured: false };

  return {
    preamble: text.slice(0, hits[0]!.start).trim(),
    sections: hits.map((hit, i) => ({
      heading: hit.heading,
      text: text.slice(hit.end, hits[i + 1]?.start).trim(),
      role: stored.find(s => s.heading.toLowerCase() === hit.heading.toLowerCase())?.role ?? BUILT_IN_ROLE_BY_HEADING.get(hit.heading.toLowerCase()) ?? null,
    })),
    structured: true,
  };
}

/** The reviewed text of every section that carries `role`, or '' when none does. */
export function noteBodyTextForRole(body: NoteBody, role: SectionRole): string {
  const matches = body.sections.filter((section) => section.role === role && section.text);
  return matches
    .map((section) => `${matches.length > 1 ? section.heading + ':\n' : ''}${section.text}`)
    .join('\n\n');
}

/** Convenience for the readers that only want one role out of a raw note. */
export function reviewedTextForRole(
  notes: string | null | undefined,
  storedSections: unknown,
  role: SectionRole,
): string {
  return noteBodyTextForRole(splitNoteBody(notes, storedSections), role);
}
