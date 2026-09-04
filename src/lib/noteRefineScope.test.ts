import { describe, it, expect } from 'vitest';
import { changedSections, straySections } from './noteRefineScope';

const HEADINGS = ['Subjective', 'Objective', 'Assessment', 'Plan'];

const NOTE = `Subjective:
Ten day cough, no fever, no shortness of breath.

Objective:
Chest clear. Temp 37.1. Sats 98% RA. BP 132/80.

Assessment:
Likely post-viral cough. No evidence of lower respiratory tract infection.

Plan:
No antibiotics. Continue ramipril 5 mg daily. Review in 3 months.`;

describe('changedSections', () => {
  it('reports nothing when the note came back identical', () => {
    expect(changedSections(NOTE, NOTE, HEADINGS)).toEqual([]);
  });

  it('names the section that moved', () => {
    const revised = NOTE.replace('Review in 3 months.', 'Review in 3 months. Return if febrile.');
    expect(changedSections(NOTE, revised, HEADINGS)).toEqual(['Plan']);
  });

  it('names every section that moved', () => {
    const revised = NOTE.replace('Chest clear.', 'Chest clear bilaterally.').replace(
      'No antibiotics.',
      'Antibiotics not indicated.',
    );
    expect(changedSections(NOTE, revised, HEADINGS)).toEqual(['Objective', 'Plan']);
  });

  it('ignores rewrapping, which is not a change to the section', () => {
    // A model that re-wraps at a different column has changed nothing
    // clinically, and flagging it would train the reader to dismiss the warning
    // that matters.
    const rewrapped = NOTE.replace(
      'Chest clear. Temp 37.1. Sats 98% RA. BP 132/80.',
      'Chest clear.\nTemp 37.1.\nSats 98% RA.\nBP 132/80.',
    );
    expect(changedSections(NOTE, rewrapped, HEADINGS)).toEqual([]);
  });

  it('reports a section the revision dropped entirely', () => {
    const truncated = NOTE.slice(0, NOTE.indexOf('Plan:'));
    expect(changedSections(NOTE, truncated, HEADINGS)).toEqual(['Plan']);
  });

  it('claims nothing when the original never parsed into sections', () => {
    // Saying "nothing else changed" about a note this cannot read apart would
    // be a claim it has no basis for.
    expect(changedSections('free text with no headings', NOTE, HEADINGS)).toEqual([]);
    expect(changedSections(NOTE, NOTE, [])).toEqual([]);
  });
});

describe('straySections', () => {
  it('is empty for a whole-note revision, which is allowed to change anything', () => {
    const revised = NOTE.replace('Chest clear.', 'Chest clear bilaterally.');
    expect(straySections(NOTE, revised, HEADINGS, null)).toEqual([]);
  });

  it('is empty when the revision stayed inside its scope', () => {
    const revised = NOTE.replace('Review in 3 months.', 'Review in 3 months. Return if febrile.');
    expect(straySections(NOTE, revised, HEADINGS, 'Plan')).toEqual([]);
  });

  it('names the sections a scoped revision touched anyway', () => {
    const revised = NOTE.replace('Chest clear.', 'Chest clear bilaterally.').replace(
      'No antibiotics.',
      'Antibiotics not indicated.',
    );
    expect(straySections(NOTE, revised, HEADINGS, 'Plan')).toEqual(['Objective']);
  });

  it('matches the scope case-insensitively', () => {
    const revised = NOTE.replace('Review in 3 months.', 'Review in 3 months. Return if febrile.');
    expect(straySections(NOTE, revised, HEADINGS, 'plan')).toEqual([]);
  });
});
