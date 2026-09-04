import type { TemplateSection } from '@/lib/noteTemplate';

/**
 * House style: how a clinician wants their notes written.
 *
 * The scribe could already choose *what sections* a note has — that is what a
 * note template is. It could not choose how the writing inside them reads, and
 * that is most of what makes a note feel like someone else's. Two physicians
 * documenting the same encounter under the same headings produce a page of
 * bullets and three paragraphs of prose, and both are correct.
 *
 * The rule that governs all of it, and the reason this module is small and the
 * prompt half of it (server/src/ai/style.ts) is not: **style is presentation,
 * never content**. "Brief" removes narrative connective text and repetition. It
 * does not remove a dose, a pertinent negative, or a hedge. Where the two
 * conflict the fact wins and the note runs long — stated in the prompt, and
 * measured by `npm run eval:style`, which runs the note evals again at each
 * style and reports whether recall moved.
 *
 * Nothing here is patient data.
 */

export const NOTE_LENGTHS = ['brief', 'standard', 'detailed'] as const;
export type NoteLength = (typeof NOTE_LENGTHS)[number];

export const NOTE_FORMATS = ['mixed', 'bullets', 'prose'] as const;
export type NoteFormat = (typeof NOTE_FORMATS)[number];

export const NOTE_ORGANIZATIONS = ['soap', 'problem-oriented'] as const;
export type NoteOrganization = (typeof NOTE_ORGANIZATIONS)[number];

/**
 * The neutral values.
 *
 * `standard` and `mixed` are neutral in the strong sense: they render to no
 * prompt text at all, so a clinician who has never opened the panel gets a
 * request byte-identical to the one this app sent before the feature existed.
 * That matters more than it looks — it is what lets the style evals attribute a
 * change in recall to the style rather than to a prompt that moved underneath
 * them.
 */
export const DEFAULT_NOTE_STYLE: NoteStyle = {
  length: 'standard',
  format: 'mixed',
  organization: 'soap',
  sectionOrder: [],
};

export interface NoteStyle {
  length: NoteLength;
  format: NoteFormat;
  /** Built-in shape used when no template is selected. Templates carry their own. */
  organization: NoteOrganization;
  /** Headings in preferred order. Empty means "the shape's own order". */
  sectionOrder: string[];
}

/** What the panel shows against each choice. */
export const NOTE_LENGTH_LABELS: Record<NoteLength, { label: string; hint: string }> = {
  brief: {
    label: 'Brief',
    hint: 'Clinical content only. No narrative framing, no restating the history back.',
  },
  standard: {
    label: 'Standard',
    hint: 'What the scribe writes unprompted.',
  },
  detailed: {
    label: 'Detailed',
    hint: 'Includes reasoning stated aloud and negatives explicitly asked about.',
  },
};

export const NOTE_FORMAT_LABELS: Record<NoteFormat, { label: string; hint: string }> = {
  mixed: {
    label: 'Mixed',
    // Worded without naming the other two options: the hint is part of the
    // radio's accessible name, and "Prose where it reads better" made
    // "Mixed" match a search for Prose.
    hint: 'Whatever suits each section — paragraphs for the history, a list for the plan.',
  },
  bullets: { label: 'Bullets', hint: 'One clinical item per line, throughout.' },
  prose: { label: 'Prose', hint: 'Continuous sentences, throughout.' },
};

export const NOTE_ORGANIZATION_LABELS: Record<NoteOrganization, { label: string; hint: string }> = {
  soap: {
    label: 'SOAP',
    hint: 'Subjective, Objective, Assessment, Plan.',
  },
  'problem-oriented': {
    label: 'Problem-oriented',
    hint: 'Assessment and plan written together under each problem addressed.',
  },
};

function oneOf<T extends string>(allowed: readonly T[], value: unknown, fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/**
 * Reads a style off a profile row, or anything shaped like one.
 *
 * Tolerant on purpose. A value the database no longer allows, a column added
 * after this browser tab loaded, a null from a profile that predates the
 * migration — each reads as the neutral choice rather than being sent to the
 * prompt builder and rejected after the clinician has finished speaking. That
 * is the same call `useScribePreferences` makes about a deleted template.
 */
export function parseNoteStyle(raw: unknown): NoteStyle {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_NOTE_STYLE };
  const row = raw as Record<string, unknown>;

  return {
    length: oneOf(NOTE_LENGTHS, row.note_style_length, DEFAULT_NOTE_STYLE.length),
    format: oneOf(NOTE_FORMATS, row.note_style_format, DEFAULT_NOTE_STYLE.format),
    organization: oneOf(
      NOTE_ORGANIZATIONS,
      row.note_style_organization,
      DEFAULT_NOTE_STYLE.organization,
    ),
    sectionOrder: parseSectionOrder(row.note_section_order),
  };
}

/** Headings off a text[] column, trimmed and de-duplicated, bounded like a template. */
export function parseSectionOrder(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const order: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const heading = item.trim();
    if (!heading) continue;
    const key = heading.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    order.push(heading);
    if (order.length >= 20) break;
  }
  return order;
}

/** True when nothing about this style would change a request. */
export function isDefaultNoteStyle(style: NoteStyle): boolean {
  return (
    style.length === DEFAULT_NOTE_STYLE.length &&
    style.format === DEFAULT_NOTE_STYLE.format &&
    style.organization === DEFAULT_NOTE_STYLE.organization &&
    style.sectionOrder.length === 0
  );
}

/**
 * Applies a stored heading order to the shape actually in force.
 *
 * The stored order goes stale the moment a template is edited, and it has to
 * survive that without either losing the clinician's arrangement or inventing
 * one. The rule:
 *
 *   - Headings the clinician ordered keep that order, first.
 *   - Headings the shape has that the order does not — a section added to the
 *     template since, or a different template entirely — follow, in the order
 *     the shape defines.
 *   - Headings in the order that the shape does not have are dropped.
 *
 * Appending rather than guessing an insertion point is the honest choice: a new
 * section's position is information nobody has recorded. The panel renders the
 * result live, so a clinician sees where a new heading landed rather than
 * discovering it in a note.
 *
 * Matching is case-insensitive because the order is stored as free text and a
 * template heading can be re-cased without meaning to reset anything.
 */
export function applySectionOrder(
  sections: readonly TemplateSection[],
  order: readonly string[],
): TemplateSection[] {
  if (order.length === 0) return [...sections];

  const remaining = new Map<string, TemplateSection>();
  for (const section of sections) remaining.set(section.heading.toLowerCase(), section);

  const ordered: TemplateSection[] = [];
  for (const heading of order) {
    const key = heading.trim().toLowerCase();
    const section = remaining.get(key);
    if (section) {
      ordered.push(section);
      remaining.delete(key);
    }
  }

  // Whatever the order did not name, in the shape's own sequence.
  for (const section of sections) {
    if (remaining.has(section.heading.toLowerCase())) ordered.push(section);
  }

  return ordered;
}

/**
 * The body fields a note-generating request carries for style.
 *
 * Kept as one function so the three call sites — first generation, regeneration
 * from a transcript, and refinement — cannot drift into sending different
 * subsets and producing notes that read differently for no reason a clinician
 * could see.
 */
export function noteStyleRequestFields(style: Pick<NoteStyle, 'length' | 'format'>): {
  noteLength: NoteLength;
  noteFormat: NoteFormat;
} {
  return { noteLength: style.length, noteFormat: style.format };
}
