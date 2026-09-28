import { diffLines } from './diff';

export interface NoteBlock { heading: string; start: number; end: number; text: string }
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Exact slices, including whitespace. Ambiguous/missing headings fail closed. */
export function noteBlocks(note: string, headings: readonly string[]): NoteBlock[] | null {
  if (!headings.length || new Set(headings.map(h => h.toLowerCase())).size !== headings.length) return null;
  const pattern = new RegExp(`^[ \\t]*(?:#{1,6}[ \\t]*)?(?:\\*\\*|__)?(${[...headings].sort((a,b) => b.length-a.length).map(escape).join('|')})(?=[ \\t]*[:*_'\\r\\n]|[ \\t]*$)(?:[ \\t]*:?[ \\t]*(?:\\*\\*|__)?[ \\t]*:?)[ \\t]*`, 'gim');
  const hits = [...note.matchAll(pattern)];
  if (hits.length !== headings.length) return null;
  const found = hits.map(hit => headings.find(h => h.toLowerCase() === hit[1].toLowerCase())!);
  if (new Set(found).size !== headings.length) return null;
  return hits.map((hit, i) => ({ heading: found[i], start: hit.index!, end: hits[i+1]?.index ?? note.length, text: note.slice(hit.index!, hits[i+1]?.index) }));
}

export function preserveLockedSections(before: string, proposed: string, headings: readonly string[], locks: readonly string[]): string {
  if (!locks.length) return proposed;
  const original = noteBlocks(before, headings);
  const next = noteBlocks(proposed, headings);
  if (!original || !next || locks.some(h => !headings.includes(h)) || original.some((block,i) => block.heading !== next[i].heading)) {
    throw new Error('Cannot safely identify locked sections. Keep the original headings and order, or unlock explicitly.');
  }
  // The preamble is also protected when locks are in use. It has no heading
  // through which the clinician could have selected it for editing.
  return before.slice(0, original[0].start) + next.map((block, i) => locks.includes(block.heading) ? original[i].text : block.text).join('');
}

export interface RevisionChunk { before: string[]; after: string[]; changed: boolean }
export function revisionChunks(before: string, after: string): RevisionChunk[] {
  const chunks: RevisionChunk[] = [];
  for (const op of diffLines(before, after)) {
    const changed = op.type !== 'same';
    if (!chunks.length || chunks[chunks.length - 1].changed !== changed) chunks.push({ before: [], after: [], changed });
    const chunk = chunks[chunks.length - 1];
    if (op.type !== 'add') chunk.before.push(op.text);
    if (op.type !== 'del') chunk.after.push(op.text);
  }
  return chunks;
}
export function selectRevision(chunks: RevisionChunk[], accepted: ReadonlySet<number>): string {
  return chunks.flatMap((chunk, i) => chunk.changed && !accepted.has(i) ? chunk.before : chunk.after).join('\n');
}
