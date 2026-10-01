/**
 * A note's text, read the way the clinician left it — the server twin of
 * src/lib/noteBody.ts.
 *
 * `patient_notes.diagnosis` and `treatment_plan` are filled once, when the
 * scribe attaches the AI draft, and never updated when the clinician edits the
 * note; they are also part of the signed content hash, so stored values cannot
 * be corrected. The reviewed assessment and plan are in `notes`, under their
 * headings. Server readers (the visit packet, the visit brief, the pre-chart
 * brief) use this to find them there rather than repeat the AI's first attempt
 * as if it were the reviewed record.
 *
 * Duplicated rather than imported for the same reason note-pdf.ts duplicates
 * documentFontFor: the server and the frontend are separate packages with no
 * shared module at runtime. src/lib/noteBody.test.ts runs both against the same
 * cases and compares the vocabulary, so they cannot drift.
 *
 * THE HEADING RULE. A heading is only a heading at the START of a line, and only
 * when it is followed by a colon or stands alone on its line. Matching it
 * anywhere, or without the colon, made "Plantar fasciitis" open a Plan section
 * ("tar fasciitis") and "suspects plantar fasciitis" start one mid-sentence.
 */

export type NoteRole = 'subjective' | 'objective' | 'assessment' | 'plan';

/** The built-in shapes (src/lib/noteTemplate.ts SOAP_SECTIONS and PROBLEM_ORIENTED_SECTIONS), with their roles. */
export const BUILT_IN_HEADING_ROLES: ReadonlyArray<readonly [string, NoteRole]> = [
  ['Subjective', 'subjective'],
  ['Objective', 'objective'],
  ['Assessment', 'assessment'],
  ['Plan', 'plan'],
  ['Reason for Visit', 'subjective'],
  ['Findings', 'objective'],
  ['Problems and Plans', 'assessment'],
  ['Follow-up and Safety-netting', 'plan'],
];

/** The two built-in shapes' headings: what is recognised in a note that carries none of its own. */
export const BUILT_IN_NOTE_HEADINGS: readonly string[] = BUILT_IN_HEADING_ROLES.map(([heading]) => heading);

/**
 * Headings custom templates commonly reuse. Tried only when none of the built-in
 * ones is present: inside a SOAP note "Impression: URTI" under Assessment or
 * "Examination: normal" under Objective is a line of that section, and splitting
 * there would empty the section that owns it.
 */
export const COMMON_NOTE_HEADINGS: readonly string[] = ['History', 'Examination', 'Impression', 'Management Plan'];

/** Everything recognised without stored headings, in the order it is tried. */
export const GENERIC_NOTE_HEADINGS: readonly string[] = [...BUILT_IN_NOTE_HEADINGS, ...COMMON_NOTE_HEADINGS];

const ROLE_BY_HEADING = new Map(BUILT_IN_HEADING_ROLES.map(([heading, role]) => [heading.toLowerCase(), role] as const));

const DECORATION_BEFORE = String.raw`(?:#{1,6}[ \t]*)?(?:\*\*|__)?[ \t]*`;
const DECORATION_AFTER = String.raw`[ \t]*(?:(?:\*\*|__)[ \t]*)?(?::[ \t]*(?:\*\*|__)?|(?=$))[ \t]*`;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface Hit {
  heading: string;
  start: number;
  end: number;
}

function locate(text: string, headings: readonly string[]): Hit[] {
  const wanted = headings.map((h) => h.trim()).filter(Boolean);
  if (!text.trim() || wanted.length === 0) return [];
  const alternation = [...wanted]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
  const pattern = new RegExp(`^[ \\t]*${DECORATION_BEFORE}(${alternation})${DECORATION_AFTER}`, 'gim');
  const hits: Hit[] = [];
  for (const match of text.matchAll(pattern)) {
    const canonical = wanted.find((h) => h.toLowerCase() === match[1]!.trim().toLowerCase());
    if (canonical) hits.push({ heading: canonical, start: match.index!, end: match.index! + match[0].length });
  }
  return hits;
}

/** The headings of `patient_notes.sections` (a jsonb array of {heading, text}), whatever shape it arrived in. */
export function storedHeadings(sections: unknown): string[] {
  if (!Array.isArray(sections)) return [];
  const headings: string[] = [];
  for (const item of sections) {
    const heading = (item as { heading?: unknown } | null)?.heading;
    if (typeof heading === 'string' && heading.trim()) headings.push(heading.trim());
  }
  return headings;
}

export interface NoteBodySection {
  heading: string;
  text: string;
  role: NoteRole | null;
}

export interface NoteBody {
  /** Text before the first heading — or the whole note when no heading was recognised. */
  preamble: string;
  sections: NoteBodySection[];
  structured: boolean;
}

/**
 * Splits the note body at its own headings: the stored ones when the note has
 * them and they occur in the text, otherwise the built-in shapes' headings,
 * otherwise the common custom ones, otherwise not at all (the whole text is the
 * preamble). Never drops text.
 */
export function splitNoteBody(notes: string | null | undefined, stored?: unknown): NoteBody {
  const text = (notes ?? '').replace(/\r\n?/g, '\n');
  const own = storedHeadings(stored);

  let hits = own.length > 0 ? locate(text, own) : [];
  if (hits.length === 0) hits = locate(text, BUILT_IN_NOTE_HEADINGS);
  if (hits.length === 0) hits = locate(text, COMMON_NOTE_HEADINGS);
  if (hits.length === 0) return { preamble: text.trim(), sections: [], structured: false };

  return {
    preamble: text.slice(0, hits[0]!.start).trim(),
    sections: hits.map((hit, i) => ({
      heading: hit.heading,
      text: text.slice(hit.end, hits[i + 1]?.start).trim(),
      role: storedRole(stored, hit.heading) ?? ROLE_BY_HEADING.get(hit.heading.toLowerCase()) ?? null,
    })),
    structured: true,
  };
}

/** The reviewed text of every section that carries `role`, or '' when none does. */
export function noteBodyTextForRole(body: NoteBody, role: NoteRole): string {
  const matches = body.sections.filter((section) => section.role === role && section.text);
  return matches
    .map((section) => `${matches.length > 1 ? section.heading + ':\n' : ''}${section.text}`)
    .join('\n\n');
}

function storedRole(stored: unknown, heading: string): NoteRole | null {
  if (!Array.isArray(stored)) return null;
  const role = stored.find(item => typeof item?.heading === 'string' && item.heading.trim().toLowerCase() === heading.toLowerCase())?.role;
  return ['subjective', 'objective', 'assessment', 'plan'].includes(role) ? role : null;
}

/**
 * The assessment and plan as the clinician left them, or null where the note
 * has no section with that built-in role. What the briefs read instead of the
 * frozen `diagnosis` / `treatment_plan` columns.
 */
export function reviewedAssessmentAndPlan(
  notes: string | null | undefined,
  stored?: unknown,
): { assessment: string | null; plan: string | null } {
  const body = splitNoteBody(notes, stored);
  return {
    assessment: noteBodyTextForRole(body, 'assessment') || null,
    plan: noteBodyTextForRole(body, 'plan') || null,
  };
}
