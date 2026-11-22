import { isDeepStrictEqual } from 'node:util';
import type { z } from 'zod';
import type { workspacePayload } from './validation.js';
type Saved = z.infer<typeof workspacePayload>;
type Label = Pick<Saved['turns'][number], 'speaker' | 'participant'>;
const sameLabel = (a: Label, b: Label) => a.speaker === b.speaker && (a.participant ?? '') === (b.participant ?? '');

/** Validate only parsed, schema-checked payloads (including unique turn indexes). */
export function validSpeakerTransition(old: Saved, next: Saved): boolean {
  const before = old.previousSpeakerDrafts ?? [], after = next.previousSpeakerDrafts ?? [], pending = old.speakerFork;
  if (after.length < before.length || after.length > before.length + 1 ||
      before.some((entry, i) => !isDeepStrictEqual(entry, after[i]))) return false;

  if (after.length === before.length) {
    // A legacy writer cannot silently drop an in-progress correction. Cancellation sends null.
    return !pending || (next.speakerFork !== undefined && old.note === next.note &&
      old.turns.length === next.turns.length && old.turns.every((t,i) => t.text === next.turns[i]!.text && sameLabel(t, next.turns[i]!)));
  }
  // Commit exactly the saved fork; do not trust a browser-supplied historical copy.
  if (!pending?.changes.length || next.speakerFork !== null || next.review || next.lockedSections.length ||
      next.note !== (pending.edited ?? old.note) || old.turns.length !== next.turns.length) return false;
  const original = after[before.length]!, changes = new Map(pending.changes.map(c => [c.index, c]));
  if (original.note !== old.note || original.changes.length !== changes.size ||
      !original.changes.every(c => changes.has(c.index) && !!old.turns[c.index] && sameLabel(c, old.turns[c.index]!))) return false;
  return old.turns.every((t,i) => t.text === next.turns[i]!.text && sameLabel(changes.get(i) ?? t, next.turns[i]!));
}
