import { describe, expect, it } from 'vitest';
import { noteBlocks, preserveLockedSections, revisionChunks, selectRevision } from './noteRevision';
describe('enforced note revision boundaries', () => {
  const headings = ['History', 'Plan'];
  const original = 'Preamble\n## History\nExact original.  \n\n## Plan\nOld plan.\n';
  it('preserves locked bytes and preamble, not just normalised text', () => {
    expect(preserveLockedSections(original, 'Other preamble\n## History\nChanged.\n## Plan\nNew plan.\n', headings, ['History']))
      .toBe('Preamble\n## History\nExact original.  \n\n## Plan\nNew plan.\n');
  });
  it.each(['## History\nA\n## History\nB\n## Plan\nC', '## History\nA', '## Plan\nA\n## History\nB'])('refuses ambiguous or reordered section boundaries', proposed => {
    expect(() => preserveLockedSections(original, proposed, headings, ['History'])).toThrow();
  });
  it('does not mistake a heading prefix in prose for a section', () => {
    expect(noteBlocks('History taking is useful.\nPlan more work.', headings)).toBeNull();
  });
  it('handles inline colon headings without dropping the first words', () => {
    const note = 'History: cough\nPlan: review';
    expect(noteBlocks(note, headings)?.map(block => block.text)).toEqual(['History: cough\n', 'Plan: review']);
    expect(preserveLockedSections(note, 'History: NEW\nPlan: next week', headings, ['History'])).toBe('History: cough\nPlan: next week');
  });
  it('accepts individual changes and preserves untouched text', () => {
    const chunks = revisionChunks('one\nold\nmiddle\nlast', 'one\nnew\nmiddle\nchanged');
    expect(selectRevision(chunks, new Set())).toBe('one\nold\nmiddle\nlast');
    expect(selectRevision(chunks, new Set([1]))).toBe('one\nnew\nmiddle\nlast');
    expect(selectRevision(chunks, new Set([1,3]))).toBe('one\nnew\nmiddle\nchanged');
  });
  it('keeps trailing newline and empty insertion semantics', () => {
    expect(selectRevision(revisionChunks('', 'hello\n'), new Set([0]))).toBe('hello\n');
    expect(selectRevision(revisionChunks('hello\n', ''), new Set())).toBe('hello\n');
  });
});
