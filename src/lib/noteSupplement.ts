/**
 * Post-visit clinician dictation, as a source the note can be built from.
 *
 * The gap: a clinician remembers the examination finding they did not say
 * aloud, or wants to add the result that arrived after the patient left. Their
 * only options were to retype the note by hand, or to re-record — and
 * re-recording replaces the transcript of a consultation that has already
 * happened, which loses the encounter to gain a sentence.
 *
 * A supplement is kept as its own row rather than appended to
 * `patient_notes.transcript`. The transcript is what was said in the room, and
 * a record that blends it with something dictated an hour later, in one column,
 * with no way to tell them apart, is no longer a transcript of anything. Every
 * supplement carries who added it and when, and reads as the clinician's own
 * words — because that is what it is.
 *
 * THE DISTINCTION THIS MODULE EXISTS FOR
 *
 * Dictation after a visit is two different things wearing the same voice:
 *
 *   "chest is clear, no added sounds"     — a clinical fact
 *   "move the differential into the plan" — an instruction about the document
 *
 * They must not be treated alike. An instruction written into the chart is
 * nonsense in the record; a fact treated as an instruction is silently dropped.
 * Worse, an instruction admitted as a *source* would let "say the chest was
 * clear" become evidence that the chest was clear — the grounding check would
 * then confirm the note against the request to write it.
 *
 * So only `finding` supplements ever become sources. `instruction` supplements
 * steer the edit and are never cited as evidence for anything.
 *
 * The classification is the clinician's, not the model's. `guessKind` seeds the
 * control and is deliberately weak — it reads imperative openings and nothing
 * more. Getting this wrong in either direction is a clinical error, and it is
 * not a judgement to hand to a heuristic or to a model when the person who
 * dictated it is right there.
 */

export const SUPPLEMENT_KINDS = ['finding', 'instruction'] as const;
export type SupplementKind = (typeof SUPPLEMENT_KINDS)[number];

export interface NoteSupplement {
  id: string;
  /** What the clinician said, after any correction they made to the transcription. */
  body: string;
  kind: SupplementKind;
  /** The heading it was directed at, or null for the note as a whole. */
  targetSection: string | null;
  createdAt: Date;
  /** Set once the clinician accepted the resulting change. */
  appliedAt: Date | null;
}

export const SUPPLEMENT_KIND_LABELS: Record<SupplementKind, { label: string; hint: string }> = {
  finding: {
    label: 'Clinical findings',
    hint: 'Something about the patient. Recorded as a source and checked against, like the transcript.',
  },
  instruction: {
    label: 'An instruction to edit',
    hint: 'Something about the note. Steers the change and is never treated as evidence.',
  },
};

/**
 * A first guess at which of the two a dictation is.
 *
 * Imperative openings only, and only ones that are about the document. "Add
 * that the chest was clear" is an instruction by this reading and a finding by
 * any sensible one, which is exactly why this seeds a control the clinician can
 * change rather than deciding anything.
 */
const EDIT_VERBS =
  /^\s*(?:please\s+)?(?:move|reword|rewrite|shorten|lengthen|tighten|expand|delete|remove|reorder|reformat|restructure|summari[sz]e|make (?:it|this|that)\b)\b/i;

export function guessKind(text: string): SupplementKind {
  return EDIT_VERBS.test(text) ? 'instruction' : 'finding';
}

export function acceptedFindings(supplements: readonly NoteSupplement[]): NoteSupplement[] {
  return supplements
    .filter((s) => s.kind === 'finding' && s.appliedAt !== null)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

/**
 * The sources a note may be checked and refined against.
 *
 * The encounter transcript first, then each accepted finding in the order it
 * was dictated, each under a heading naming it as a later addition. The
 * labelling is not decoration: without it the model reads an hour-old dictation
 * as part of the consultation, and a grounding result would report a supplement
 * as something the patient said.
 *
 * Only accepted findings are included. A supplement the clinician recorded and
 * then cancelled describes a note that does not exist, and one still awaiting
 * review has not been agreed to by anyone.
 */
export function composeSources(
  transcript: string,
  supplements: readonly NoteSupplement[],
): string {
  const accepted = acceptedFindings(supplements);

  if (accepted.length === 0) return transcript;

  const blocks = accepted.map((s) => {
    const when = s.createdAt.toISOString();
    const scope = s.targetSection ? ` — ${s.targetSection}` : '';
    return `[Clinician addition after the visit, ${when}${scope}]\n${s.body.trim()}`;
  });

  const head = transcript.trim();
  return head ? [head, ...blocks].join('\n\n') : blocks.join('\n\n');
}

/**
 * The marker the supplement prompt uses to report a clash with the note.
 *
 * Mirrors `NOT APPLIED:` in src/lib/diff.ts, for the same reason: lifted out
 * before the text is shown so it cannot be mistaken for — or filed as —
 * clinical content. A contradiction is the one thing here a clinician must
 * resolve themselves, and it belongs above the diff rather than inside the
 * note.
 */
const CONTRADICTS = /^CONTRADICTS:\s*(.+)$/gim;

export function splitContradictions(note: string): { note: string; contradictions: string[] } {
  const matches = [...note.matchAll(CONTRADICTS)];
  if (matches.length === 0) return { note, contradictions: [] };

  let stripped = note;
  const contradictions: string[] = [];
  for (const match of matches) {
    contradictions.push(match[1]!.trim());
    stripped = stripped.replace(match[0], '');
  }
  return { note: stripped.replace(/\n{3,}/g, '\n\n').trimEnd(), contradictions };
}

/**
 * Whether the draft moved while a transcription or refinement was in flight.
 *
 * Both calls are slow enough for a clinician to keep typing through, and the
 * proposal that comes back describes the note as it was when the request left.
 * Applying it would silently discard whatever they wrote in between — the edit
 * would not appear in the diff they approved, because the diff was computed
 * against a note that no longer exists.
 *
 * Compared on exact text rather than a hash of it: this runs on strings already
 * in memory, and a hash would add a way to be subtly wrong for no benefit.
 */
export function proposalIsStale(noteWhenRequested: string, noteNow: string): boolean {
  return noteWhenRequested !== noteNow;
}
