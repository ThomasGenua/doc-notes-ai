/**
 * Taking back an applied revision.
 *
 * Refinement already shows a diff before anything is applied, which catches the
 * revision a clinician can see is wrong. It does not catch the one they accept
 * and then, reading the note as a whole, decide they preferred before — and at
 * that point the previous text is gone, because "Apply" replaced it.
 *
 * NoteDetailView already kept one previous version for exactly this
 * (`previousSoap`), and the scribe kept none, so the same action was reversible
 * in one screen and final in the other. This is the shared piece so both behave
 * the same way.
 *
 * A bounded stack rather than a single slot, because section-level refinement
 * makes several small revisions in a row the normal case: tighten the plan,
 * then the history, then decide the plan was better before.
 *
 * Kept in component state only. This is an editing convenience for text that
 * has not been saved yet — writing it anywhere would put note text somewhere
 * new, which is not a trade worth making for an undo button.
 */

/** Deep enough for a run of section edits, shallow enough to stay a stack. */
export const UNDO_DEPTH = 10;

/**
 * Records the text being replaced.
 *
 * A revision that changed nothing is not pushed: an undo that appears to do
 * nothing reads as a broken button, and the entry would displace a real one.
 */
export function pushUndo(stack: readonly string[], replaced: string, replacement: string): string[] {
  if (replaced === replacement) return [...stack];
  return [...stack, replaced].slice(-UNDO_DEPTH);
}

/** The most recent previous version, and the stack without it. */
export function popUndo(stack: readonly string[]): { previous: string | null; rest: string[] } {
  if (stack.length === 0) return { previous: null, rest: [] };
  return { previous: stack[stack.length - 1] ?? null, rest: stack.slice(0, -1) };
}
