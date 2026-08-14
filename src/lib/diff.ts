export type DiffOp = { type: 'same' | 'add' | 'del'; text: string };

/**
 * Line diff by longest common subsequence.
 *
 * Lifted out of SoapDiffDialog so the refinement flow shows changes the same
 * way regeneration does. Two different renderings of "what changed in this
 * note" would be worse than one imperfect one: a clinician approving an edit
 * needs the same reading every time, whatever produced the edit.
 *
 * Line granularity is deliberate. A word-level diff looks more precise and
 * reads worse on clinical prose, where a reworded sentence becomes a scatter of
 * fragments and the reviewer loses the sentence.
 */
export function diffLines(a: string, b: string): DiffOp[] {
  // An empty string is zero lines, not one empty one. `''.split('\n')` gives
  // [''], which renders a phantom removed line against an empty side — so a
  // first draft appears to have deleted something that never existed.
  const aLines = a ? a.split('\n') : [];
  const bLines = b ? b.split('\n') : [];
  const m = aLines.length;
  const n = bLines.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = aLines[i] === bLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aLines[i] === bLines[j]) {
      ops.push({ type: 'same', text: aLines[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', text: aLines[i++] });
    } else {
      ops.push({ type: 'add', text: bLines[j++] });
    }
  }
  while (i < m) ops.push({ type: 'del', text: aLines[i++] });
  while (j < n) ops.push({ type: 'add', text: bLines[j++] });
  return ops;
}

/** Added and removed line counts, for a summary line above a diff. */
export function diffStat(ops: DiffOp[]): { added: number; removed: number } {
  return {
    added: ops.filter((o) => o.type === 'add').length,
    removed: ops.filter((o) => o.type === 'del').length,
  };
}

/**
 * The marker the refinement prompt uses to say it could not do what was asked.
 *
 * The model is told to add a line starting with this rather than invent
 * content the transcript does not support. Pulling it out of the note and
 * showing it separately is the point — left inline it reads as part of the
 * clinical text, and it would be filed into the chart as though it were.
 */
const NOT_APPLIED = /^NOT APPLIED:\s*(.+)$/im;

export function splitRefusal(note: string): { note: string; refusal: string | null } {
  const match = note.match(NOT_APPLIED);
  if (!match) return { note, refusal: null };
  return {
    note: note.replace(match[0], '').trimEnd(),
    refusal: match[1].trim(),
  };
}
