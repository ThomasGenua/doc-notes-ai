import { describe, it, expect } from 'vitest';
import { UNDO_DEPTH, popUndo, pushUndo } from './noteUndo';

describe('pushUndo', () => {
  it('records the text that was replaced', () => {
    expect(pushUndo([], 'before', 'after')).toEqual(['before']);
  });

  it('ignores a revision that changed nothing', () => {
    // An undo entry that restores what is already there reads as a broken
    // button, and it would push a real entry off the end of the stack.
    expect(pushUndo(['first'], 'same', 'same')).toEqual(['first']);
  });

  it('keeps the most recent versions when the stack is full', () => {
    let stack: string[] = [];
    for (let i = 0; i < UNDO_DEPTH + 5; i++) stack = pushUndo(stack, `v${i}`, `v${i + 1}`);
    expect(stack).toHaveLength(UNDO_DEPTH);
    expect(stack[0]).toBe(`v${5}`);
    expect(stack[stack.length - 1]).toBe(`v${UNDO_DEPTH + 4}`);
  });

  it('does not mutate the stack it was given', () => {
    const stack = ['first'];
    pushUndo(stack, 'before', 'after');
    expect(stack).toEqual(['first']);
  });
});

describe('popUndo', () => {
  it('returns nothing from an empty stack', () => {
    expect(popUndo([])).toEqual({ previous: null, rest: [] });
  });

  it('unwinds in the order the revisions were applied', () => {
    let stack = pushUndo([], 'v1', 'v2');
    stack = pushUndo(stack, 'v2', 'v3');

    const first = popUndo(stack);
    expect(first.previous).toBe('v2');
    const second = popUndo(first.rest);
    expect(second.previous).toBe('v1');
    expect(popUndo(second.rest).previous).toBeNull();
  });
});
