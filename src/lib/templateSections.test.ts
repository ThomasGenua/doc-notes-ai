// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { parseSectionsText } from '@/lib/templateSections';

/**
 * The parser is the part of the editor that decides what the scribe is asked
 * to write, so a mistake here changes every note generated from the template.
 */
describe('parseSectionsText', () => {
  it('reads one heading per line', () => {
    expect(parseSectionsText('Subjective\nObjective\nPlan')).toEqual([
      { heading: 'Subjective' },
      { heading: 'Objective' },
      { heading: 'Plan' },
    ]);
  });

  it('reads an instruction after the separator', () => {
    expect(parseSectionsText('Objective :: include vitals')).toEqual([
      { heading: 'Objective', instruction: 'include vitals' },
    ]);
  });

  it('keeps a separator that appears inside the instruction', () => {
    // "::" is a plausible thing to type in an instruction, and losing the tail
    // would silently truncate what the scribe was told to do.
    expect(parseSectionsText('Plan :: follow up :: in six weeks')).toEqual([
      { heading: 'Plan', instruction: 'follow up :: in six weeks' },
    ]);
  });

  it('ignores blank lines and stray whitespace rather than making empty sections', () => {
    // A heading of "" passes the client but violates the database CHECK
    // constraint, so the save would fail with a constraint error the clinician
    // cannot act on.
    expect(parseSectionsText('  Subjective  \n\n\n   \nPlan\n')).toEqual([
      { heading: 'Subjective' },
      { heading: 'Plan' },
    ]);
  });

  it('drops a line that is only a separator', () => {
    expect(parseSectionsText('::\nPlan')).toEqual([{ heading: 'Plan' }]);
  });

  it('preserves the order the clinician typed', () => {
    // Order is the whole point: it is the order the note is written in.
    const out = parseSectionsText('Plan\nAssessment\nSubjective');
    expect(out.map((s) => s.heading)).toEqual(['Plan', 'Assessment', 'Subjective']);
  });
});
