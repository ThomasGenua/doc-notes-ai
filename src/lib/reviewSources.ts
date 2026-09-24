import type { NoteSupplement } from '@/lib/noteSupplement';
import type { ReviewSource } from '@/lib/sourceLocator';
import { inEnglish, type Translate } from '@/lib/uiMessages';

/**
 * The set of sources a note can be checked against, and the identity of that
 * set at a moment in time.
 *
 * Two jobs that belong together because they are the same fact seen twice.
 *
 * WHAT THE SOURCES ARE, SEPARATELY
 *
 * The grounding check is sent one blob — composeSources() glues the transcript
 * and the accepted post-visit dictations together with labels, because the
 * model needs them in one message. That blob is the wrong shape for review: a
 * quote found inside it can be attributed to "the transcript" when it actually
 * came from something the clinician dictated an hour after the patient left.
 * Those are different claims about where a fact came from, and the whole point
 * of the supplement feature was to keep them apart.
 *
 * So the same material is also kept as separate documents, each carrying who
 * recorded it and when. Attribution is then derived by looking for the quote in
 * each one, rather than by believing the model's own answer about which source
 * it used — and the two disagree in exactly the case worth catching.
 *
 * WHAT A SNAPSHOT IS
 *
 * A grounding result describes one note, one transcript, one set of accepted
 * supplements, for one patient. The moment any of those changes, the result is
 * about a document that no longer exists. The panel already cleared its state
 * when its props changed; what it could not do is recognise a reply arriving
 * from a request that left before the change — which lands looking exactly like
 * a fresh, correct result.
 *
 * A snapshot is the identity of that input. A response is only accepted if the
 * snapshot it was requested under still matches the one on screen.
 *
 * Deliberately a plain string of identifiers and lengths rather than a hash of
 * the text. A hash would be a second thing that can be subtly wrong, and this
 * runs on strings already in memory. Text is compared by value where it is
 * short enough to matter and by length where it is not — see `snapshotOf`.
 */

/** How a source is described on screen, and how it is ordered in the list. */
const KIND_ORDER: Record<ReviewSource['kind'], number> = {
  transcript: 0,
  supplement: 1,
  chart: 2,
};

export interface BuildSourcesInput {
  /** The encounter transcript exactly as stored. */
  transcript: string;
  /** Chart material that was available when the note was written. */
  chart?: string;
  /** Post-visit dictations. Only accepted findings become sources. */
  supplements?: readonly NoteSupplement[];
  /** When the encounter happened, where the caller knows it. */
  encounterAt?: Date | null;
  /** Who recorded the supplements — the signed-in clinician. */
  clinicianName?: string | null;
}

/**
 * The sources, as separate documents with their provenance attached.
 *
 * Only accepted findings are included, matching composeSources exactly: a
 * dictation the clinician cancelled describes a note that does not exist, one
 * still awaiting review has not been agreed to by anyone, and an *instruction*
 * is about the document rather than about the patient — admitting it as a
 * source would let "say the chest was clear" become evidence that the chest was
 * clear.
 *
 * A source with no text is dropped rather than listed as empty. "Chart at the
 * time of writing" above nothing reads as a chart that was empty, which is a
 * claim about the patient this cannot make.
 */
export function buildReviewSources(input: BuildSourcesInput): ReviewSource[] {
  const sources: ReviewSource[] = [];

  if (input.transcript.trim()) {
    sources.push({
      id: 'transcript',
      kind: 'transcript',
      label: 'Encounter transcript',
      text: input.transcript,
      recordedAt: input.encounterAt ?? null,
      // Deliberately absent. The transcript is what was said in the room by
      // more than one person, and naming an author would attribute all of it
      // to one of them.
      author: null,
      version: null,
    });
  }

  for (const supplement of accepted(input.supplements ?? [])) {
    sources.push({
      id: `supplement:${supplement.id}`,
      kind: 'supplement',
      label: supplement.targetSection
        ? `Clinician addition after the visit — ${supplement.targetSection}`
        : 'Clinician addition after the visit',
      text: supplement.body,
      recordedAt: supplement.createdAt,
      author: input.clinicianName ?? null,
      version: null,
    });
  }

  if (input.chart?.trim()) {
    sources.push({
      id: 'chart',
      kind: 'chart',
      // "at the time of writing" is load-bearing: the chart has moved on since,
      // and a clinician reading this months later should not take it as the
      // current record.
      label: 'Chart material available when the note was written',
      text: input.chart,
      // The chart context is assembled from live allergy and medication rows
      // at the moment the check runs, so it has no date of its own and
      // inventing one would be a fabricated provenance.
      recordedAt: null,
      author: null,
      version: null,
    });
  }

  return sources.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}

function accepted(supplements: readonly NoteSupplement[]): NoteSupplement[] {
  return supplements
    .filter((s) => s.kind === 'finding' && s.appliedAt !== null)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

/** How a source is introduced in the panel, under its label. */
export function sourceProvenance(
  source: ReviewSource,
  formatDate: (d: Date) => string,
  ui: Translate = inEnglish,
): string {
  const parts: string[] = [];
  if (source.recordedAt) parts.push(formatDate(source.recordedAt));
  if (source.author) parts.push(source.author);
  if (source.version) parts.push(ui('version {version}', { version: source.version }));
  // Said plainly rather than left blank. A source with no recorded date is a
  // different thing from one whose date nobody looked up.
  return parts.length > 0 ? parts.join(' · ') : ui('No recorded date or author');
}

/**
 * The identity of everything a check was run against.
 *
 * Opaque by design — compare it, do not parse it.
 */
export type ReviewSnapshot = string;

export interface SnapshotInput {
  patientId?: string | null;
  /** The encounter or note this review belongs to. */
  encounterId?: string | null;
  note: string;
  sources: readonly ReviewSource[];
}

/**
 * Builds the snapshot for a set of inputs.
 *
 * The note is included by exact text, because an edit of a single word is
 * exactly the change that must invalidate a result and a length would miss it.
 * Sources are included by id and length: their ids already change when the set
 * changes, a transcript is long enough that carrying it in a comparison key is
 * wasteful, and the case where a transcript is REPLACED by one of identical
 * length while keeping the same id does not arise — a replacement writes a new
 * row. Where it could arise, the note that was generated from it changes too.
 */
export function snapshotOf(input: SnapshotInput): ReviewSnapshot {
  const sources = input.sources
    .map((s) => `${s.id}:${s.text.length}`)
    .join('|');
  return [
    `patient=${input.patientId ?? ''}`,
    `encounter=${input.encounterId ?? ''}`,
    `sources=${sources}`,
    `note=${input.note}`,
  ].join('\n');
}

/**
 * Whether a response can still be applied to what is on screen.
 *
 * Called on arrival rather than only on prop change. The panel clearing its
 * state when the note changes does nothing about a request that left before
 * the edit and returns after it: that reply carries findings about the previous
 * text, arrives into an empty panel, and renders as a fresh result for a note
 * it never read.
 */
export function snapshotStillCurrent(requested: ReviewSnapshot, current: ReviewSnapshot): boolean {
  return requested === current;
}
