/**
 * Checking that a proposed answer actually came from the records it names.
 *
 * A model asked to fill a form from a chart will fill it. Where a source says
 * nothing, the shape of the question still suggests an answer, and the answer
 * arrives with a citation attached because the response format asks for one.
 * The citation is the part that makes this dangerous: a clinician reviewing
 * thirty fields reads "Source: note of 12 March" and moves on.
 *
 * So every excerpt is checked against the text it claims to come from, on the
 * server, before the clinician sees any of it. Three things are refused:
 *
 *   An id that was not in the authorised selection. The model cannot invent a
 *   record it was never given, and if it does, nothing downstream should
 *   resolve that id into a real note.
 *
 *   An excerpt that is not in the named source. Quoting the right source with
 *   the wrong words is the same failure as quoting a source that does not
 *   exist, and it is more convincing.
 *
 *   An excerpt short enough to match by accident. "the" appears in every note.
 *
 * A proposal that fails any of these is not shown as a suggestion with a
 * warning — it is demoted to `needs-info`, which is what the record actually
 * supports. Showing it with a caveat would put the fabricated text in front of
 * the clinician, and text on a screen is what gets accepted.
 */
import type { ResolvedSource } from './sources.js';

/**
 * Whitespace, case and punctuation are collapsed before matching.
 *
 * Identical to normalizeForMatch in src/lib/grounding.ts, and deliberately so:
 * a model quoting accurately still reflows line breaks and normalises the
 * speech engine's punctuation, and matching literally would reject correct
 * quotes for cosmetic reasons. The two copies exist because one runs in the
 * browser and one behind the trust boundary; the browser's is a convenience and
 * this one is the control.
 */
export function normalizeForMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[‘’“”]/g, "'")
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Below this, a match says nothing. Mirrors the grounding check's threshold. */
const MIN_EXCERPT_WORDS = 4;

export function isSubstantialExcerpt(normalised: string): boolean {
  return normalised.split(' ').filter(Boolean).length >= MIN_EXCERPT_WORDS;
}

export interface RawEvidence {
  sourceId?: unknown;
  excerpt?: unknown;
  origin?: unknown;
}

export interface RawProposal {
  fieldId?: unknown;
  value?: unknown;
  evidence?: unknown;
  limitation?: unknown;
  conflict?: unknown;
}

export const EVIDENCE_ORIGINS = [
  'clinician-note',
  'structured-chart',
  'patient-reported',
  'imported-record',
] as const;
export type EvidenceOrigin = (typeof EVIDENCE_ORIGINS)[number];

export interface CheckedEvidence {
  sourceId: string;
  sourceVersion: number | null;
  sourceDate: string;
  excerpt: string;
  origin: EvidenceOrigin;
}

export interface CheckedProposal {
  fieldId: string;
  /** Empty whenever the evidence did not survive. */
  value: string;
  evidence: CheckedEvidence[];
  /** Why this field could not be answered, when it could not. */
  limitation: string | null;
  conflict: { summary: string; statements: Array<{ text: string; sourceId: string; sourceDate: string }> } | null;
  /** What was thrown away and why, for the response and for tests. */
  rejected: string[];
}

/**
 * Validates one model proposal against the sources that were actually sent.
 *
 * `allowedFieldIds` is the set of FACTUAL fields in the template. A proposal
 * for anything else — a judgment field the prompt never received, or a field id
 * the model made up — is discarded outright.
 */
export function checkProposal(
  raw: RawProposal,
  sources: ReadonlyArray<ResolvedSource>,
  allowedFieldIds: ReadonlySet<string>,
): CheckedProposal | null {
  const fieldId = typeof raw.fieldId === 'string' ? raw.fieldId.trim() : '';
  if (!fieldId || !allowedFieldIds.has(fieldId)) return null;

  const byId = new Map(sources.map((s) => [s.id, s]));
  const rejected: string[] = [];

  const conflict = readConflict(raw.conflict, byId, rejected);
  const evidence: CheckedEvidence[] = [];

  for (const item of Array.isArray(raw.evidence) ? raw.evidence : []) {
    if (!item || typeof item !== 'object') continue;
    const { sourceId, excerpt, origin } = item as RawEvidence;

    if (typeof sourceId !== 'string' || !byId.has(sourceId)) {
      rejected.push(`cited a record that was not selected: ${String(sourceId)}`);
      continue;
    }
    const source = byId.get(sourceId)!;

    if (typeof excerpt !== 'string' || !excerpt.trim()) {
      rejected.push(`cited ${source.label} with no quotation`);
      continue;
    }

    const needle = normalizeForMatch(excerpt);
    if (!isSubstantialExcerpt(needle)) {
      rejected.push(`quotation from ${source.label} was too short to verify`);
      continue;
    }
    if (!normalizeForMatch(source.content).includes(needle)) {
      // The convincing failure: right source, words that are not in it.
      rejected.push(`quotation was not found in ${source.label}`);
      continue;
    }

    evidence.push({
      sourceId,
      sourceVersion: source.version,
      sourceDate: source.sourceDate,
      excerpt: excerpt.trim(),
      origin: readOrigin(origin, source),
    });
  }

  const value = typeof raw.value === 'string' ? raw.value.trim() : '';
  const limitation = typeof raw.limitation === 'string' && raw.limitation.trim()
    ? raw.limitation.trim()
    : null;

  // The rule the whole module exists for: an answer with nothing behind it is
  // not an answer. It becomes an unanswered field with a reason, never a
  // suggestion the clinician has to talk themselves out of.
  if (evidence.length === 0 && !conflict) {
    return {
      fieldId,
      value: '',
      evidence: [],
      conflict: null,
      limitation:
        limitation ??
        (rejected.length > 0
          ? 'A draft answer was produced but could not be traced to the selected records, so it was discarded.'
          : 'The selected records do not answer this.'),
      rejected,
    };
  }

  return { fieldId, value, evidence, conflict, limitation, rejected };
}

function readOrigin(raw: unknown, source: ResolvedSource): EvidenceOrigin {
  if (typeof raw === 'string' && (EVIDENCE_ORIGINS as readonly string[]).includes(raw)) {
    return raw as EvidenceOrigin;
  }
  // Fall back to what the source itself is rather than guessing. Attribution
  // matters on a form — "the patient reports" and "I found" are different
  // claims — so an unrecognised label becomes the source's own nature.
  return source.kind === 'chart' ? 'structured-chart' : 'clinician-note';
}

function readConflict(
  raw: unknown,
  byId: Map<string, ResolvedSource>,
  rejected: string[],
): CheckedProposal['conflict'] {
  if (!raw || typeof raw !== 'object') return null;
  const { summary, statements } = raw as { summary?: unknown; statements?: unknown };
  if (typeof summary !== 'string' || !summary.trim()) return null;
  if (!Array.isArray(statements)) return null;

  const checked: Array<{ text: string; sourceId: string; sourceDate: string }> = [];
  for (const item of statements) {
    if (!item || typeof item !== 'object') continue;
    const { text, sourceId } = item as { text?: unknown; sourceId?: unknown };
    if (typeof text !== 'string' || !text.trim()) continue;
    if (typeof sourceId !== 'string' || !byId.has(sourceId)) {
      rejected.push(`conflict cited a record that was not selected: ${String(sourceId)}`);
      continue;
    }
    const source = byId.get(sourceId)!;
    if (!normalizeForMatch(source.content).includes(normalizeForMatch(text))) {
      rejected.push(`conflicting statement was not found in ${source.label}`);
      continue;
    }
    checked.push({ text: text.trim(), sourceId, sourceDate: source.sourceDate });
  }

  // A conflict needs two sides. One surviving statement is not a disagreement,
  // and presenting it as one would ask the clinician to resolve nothing.
  return checked.length >= 2 ? { summary: summary.trim(), statements: checked } : null;
}
