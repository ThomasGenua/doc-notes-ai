/**
 * How a note reads on the patient timeline.
 *
 * The timeline listed every note row as a clinical note and captioned it with
 * `diagnosis` — a field the AI draft fills in and nobody has reviewed until the
 * note is signed. An unreviewed draft, or one the clinician rejected, sat
 * among the signed record looking like part of it, with a model's diagnosis
 * under it.
 */
export type NoteKind = 'signed' | 'rejected' | 'draft';

/** Signed means the database says so: a signing time, or the approved status that sets one. */
export function noteKind(note: { status?: string | null; signed_at?: string | null }): NoteKind {
  if (note.signed_at || note.status === 'approved') return 'signed';
  if (note.status === 'rejected') return 'rejected';
  return 'draft';
}

/**
 * The start of the note's own text, on one line. Headings and emphasis marks
 * are dropped so the excerpt reads as prose; null when there is no text.
 */
export function noteExcerpt(text: string | null | undefined, max = 160): string | null {
  const flat = (text ?? '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/(\*\*|__)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!flat) return null;
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}
