import { describe, it, expect } from 'vitest';
import { markEmptySections } from './noteTemplate';

const H = ['Subjective', 'Objective', 'Assessment', 'Plan'];

describe('markEmptySections', () => {
  it('puts a *** blank in a section the dictation left empty', () => {
    const out = markEmptySections('Subjective: cough\nObjective:\nAssessment: URTI\nPlan: fluids', H);
    expect(out).toMatch(/Objective: \*\*\*/);
    expect(out).toContain('Subjective: cough');
  });
  it('adds a missing section as a *** blank', () => {
    const out = markEmptySections('Subjective: cough\nObjective: clear\nAssessment: URTI', H);
    expect(out).toMatch(/Plan: \*\*\*$/);
  });
  it('leaves a complete note unchanged', () => {
    const n = 'Subjective: a\nObjective: b\nAssessment: c\nPlan: d';
    expect(markEmptySections(n, H)).toBe(n);
  });
  it('leaves a note with no headings unchanged', () => {
    expect(markEmptySections('free text', H)).toBe('free text');
  });
});
