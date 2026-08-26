import { describe, it, expect } from 'vitest';
import { diffLines, diffStat, splitRefusal } from './diff';

describe('diffLines', () => {
  it('reports no change for identical text', () => {
    const ops = diffLines('a\nb', 'a\nb');
    expect(ops.every((o) => o.type === 'same')).toBe(true);
    expect(diffStat(ops)).toEqual({ added: 0, removed: 0 });
  });

  it('marks an inserted line without disturbing its neighbours', () => {
    const ops = diffLines('Plan:\nRest.', 'Plan:\nRest.\nReturn if worse.');
    expect(diffStat(ops)).toEqual({ added: 1, removed: 0 });
    expect(ops.find((o) => o.type === 'add')?.text).toBe('Return if worse.');
  });

  it('marks a removed line', () => {
    const ops = diffLines('Plan:\nRest.\nIbuprofen.', 'Plan:\nRest.');
    expect(diffStat(ops)).toEqual({ added: 0, removed: 1 });
    expect(ops.find((o) => o.type === 'del')?.text).toBe('Ibuprofen.');
  });

  it('shows a reworded line as one removal and one addition', () => {
    const ops = diffLines('Rest for a week.', 'Rest for two weeks.');
    expect(diffStat(ops)).toEqual({ added: 1, removed: 1 });
  });

  it('keeps the unchanged lines when text is rewritten around them', () => {
    // The reviewer's anchor. A diff that renders everything as changed is not
    // reviewable, which for a clinical note means it gets approved unread.
    const before = 'Subjective:\nCough.\nObjective:\nChest clear.\nPlan:\nRest.';
    const after = 'Subjective:\nCough for three days.\nObjective:\nChest clear.\nPlan:\nRest.';
    const ops = diffLines(before, after);
    expect(ops.filter((o) => o.type === 'same').map((o) => o.text)).toContain('Chest clear.');
    expect(diffStat(ops)).toEqual({ added: 1, removed: 1 });
  });

  it('treats an empty side as no lines rather than one blank one', () => {
    // `''.split('\n')` is [''], so without special-casing this a first draft
    // shows a removed line against nothing, and clearing a note shows an added
    // blank. Both are phantom changes in a review a clinician has to sign off.
    expect(diffStat(diffLines('', 'Plan:\nRest.'))).toEqual({ added: 2, removed: 0 });
    expect(diffStat(diffLines('Plan:\nRest.', ''))).toEqual({ added: 0, removed: 2 });
    expect(diffLines('', '')).toEqual([]);
  });
});

describe('splitRefusal', () => {
  it('leaves an ordinary note alone', () => {
    expect(splitRefusal('Plan:\nRest.')).toEqual({ note: 'Plan:\nRest.', refusal: null });
  });

  it('lifts the refusal out of the note text', () => {
    // Left inline this reads as clinical content and would be filed into the
    // chart as though a clinician had written it.
    const { note, refusal } = splitRefusal(
      'Plan:\nRest.\n\nNOT APPLIED: the transcript does not mention a chest x-ray.',
    );
    expect(note).toBe('Plan:\nRest.');
    expect(refusal).toBe('the transcript does not mention a chest x-ray.');
  });

  it('matches the marker whatever case the model used', () => {
    expect(splitRefusal('Plan:\nRest.\nnot applied: no BP was recorded.').refusal).toBe(
      'no BP was recorded.',
    );
  });
});
