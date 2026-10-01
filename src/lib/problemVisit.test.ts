import { describe, expect, it } from 'vitest';
import { editProblemSection, problemVisitSections, validVisitProblems } from './problemVisit';
import { orderedSections, splitByHeadings, textForRole } from './noteTemplate';
import { preserveLockedSections, noteBlocks } from './noteRevision';
import { splitNoteBody, noteBodyTextForRole } from './noteBody';
import { splitNoteBody as serverSplit, noteBodyTextForRole as serverRole } from '../../server/src/clinical/note-body';
import { readSections } from '../../server/src/ai/sections';

describe('per-problem visit sections', () => {
  const sections = problemVisitSections(['Cough', 'Blood pressure review']);
  const headings = sections.map(s => s.heading);
  const note = sections.map((s, i) => `${s.heading}:\nReviewed ${i}.`).join('\n\n');
  it('sends twenty bounded, unique headings at the five-topic maximum', () => {
    const maximum = problemVisitSections(['1', '2', '3', '4', '5'].map(x => x.repeat(48)));
    expect(maximum).toHaveLength(20);
    expect(readSections(maximum).error).toBeNull();
    for (const names of [[], ['A', 'a'], ['A:B'], ['one\ntwo'], ['x'.repeat(49)], ['1','2','3','4','5','6']]) expect(validVisitProblems(names)).toBe(false);
  });
  it('round-trips each problem, retaining role metadata and all plans/follow-up in both readers', () => {
    const split = splitByHeadings(note, headings);
    expect(split.missing).toEqual([]);
    const stored = orderedSections(sections, split, true);
    const client = splitNoteBody(note, stored), server = serverSplit(note, stored);
    expect(client).toEqual(server);
    expect(noteBodyTextForRole(client, 'plan')).toEqual(serverRole(server, 'plan'));
    expect(textForRole(sections, split, 'plan')).toContain('P2 — Blood pressure review — Follow-up:\nReviewed 7.');
    expect(noteBodyTextForRole(client, 'assessment')).toContain('Reviewed 5.');
    // Metadata is not stale clinical evidence: readers always take the current body.
    expect(noteBodyTextForRole(splitNoteBody(note.replace('Reviewed 5.', 'Human correction.'), stored), 'assessment')).toContain('Human correction.');
  });
  it('edits only one exact block and preserves locked problems through AI revisions', () => {
    const edited = editProblemSection(note, headings, headings[6], 'Changed plan.');
    const originalBlocks = noteBlocks(note, headings)!, editedBlocks = noteBlocks(edited, headings)!;
    originalBlocks.forEach((block, index) => { if (index !== 6) expect(editedBlocks[index].text).toBe(block.text); });
    const revised = sections.map(s => `${s.heading}:\nAI revision.`).join('\n\n');
    const protectedNote = preserveLockedSections(edited, revised, headings, headings.slice(0, 4));
    expect(noteBlocks(protectedNote, headings)!.slice(0,4)).toEqual(noteBlocks(edited, headings)!.slice(0,4));
    expect(() => editProblemSection(note, headings, headings[0], `${headings[1]}:\nInjected`)).toThrow();
    expect(() => preserveLockedSections(note, revised.replace(headings[3], 'Missing heading'), headings, [headings[0]])).toThrow();
  });
});
