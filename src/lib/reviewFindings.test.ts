import { describe, it, expect } from 'vitest';
import {
  buildFindings,
  changedHeadings,
  clearMark,
  insertIntoSection,
  locateInNote,
  markReviewed,
  marksAfterNoteEdit,
  reviewProgress,
  type ReviewMark,
} from './reviewFindings';
import { buildReviewSources } from './reviewSources';
import type { GroundedClaim, NoteOmission } from './grounding';

const HEADINGS = ['Subjective', 'Objective', 'Assessment', 'Plan'];

const NOTE = [
  'Subjective',
  'Right knee pain since Tuesday. No fever.',
  '',
  'Objective',
  'Knee swollen and warm. Blood pressure 120/80.',
  '',
  'Assessment',
  'Likely inflammatory arthropathy.',
  '',
  'Plan',
  'Ibuprofen 400 mg three times daily. Review in one week.',
].join('\n');

const TRANSCRIPT = [
  'Doctor: what brings you in?',
  'Patient: my right knee has been painful since Tuesday.',
  'Doctor: any fever?',
  'Patient: no fever. But I am allergic to penicillin, quite badly.',
].join('\n');

const CHART = 'Active problems: hypertension. Allergies: none recorded.';

const sources = buildReviewSources({ transcript: TRANSCRIPT, chart: CHART });

const claim = (over: Partial<GroundedClaim> & { text: string; status: GroundedClaim['status'] }): GroundedClaim => ({
  section: 'objective',
  evidence: '',
  ...over,
});

describe('buildFindings', () => {
  it('lists only what needs the clinician, not every grounded line', () => {
    const findings = buildFindings(
      [
        claim({ text: 'Knee swollen and warm.', status: 'supported', evidence: 'painful since Tuesday' }),
        claim({ text: 'Blood pressure 120/80.', status: 'chart', evidence: 'hypertension' }),
        claim({ text: 'Likely inflammatory arthropathy.', status: 'unsupported' }),
      ],
      [],
      sources,
      NOTE,
    );

    expect(findings.map((f) => f.statement)).toEqual(['Likely inflammatory arthropathy.']);
  });

  it('puts a contradiction above an omission above an unsupported line', () => {
    const findings = buildFindings(
      [
        claim({ text: 'Unsupported line.', status: 'unsupported' }),
        claim({ text: 'Contradicted line.', status: 'contradicted', evidence: 'no fever' }),
      ],
      [{ summary: 'Penicillin allergy discussed.', quote: 'allergic to penicillin', category: 'allergy' }],
      sources,
      NOTE,
    );

    expect(findings.map((f) => f.kind)).toEqual(['contradicted', 'omission', 'unsupported']);
  });

  it('attributes a quote to the source it is actually in', () => {
    const findings = buildFindings(
      [claim({ text: 'Has hypertension.', status: 'contradicted', evidence: 'Active problems: hypertension' })],
      [],
      sources,
      NOTE,
    );

    expect(findings[0]!.source.status).toBe('located');
    expect(findings[0]!.source.sourceId).toBe('chart');
  });

  it('says plainly that an unsupported claim has no source', () => {
    // The most important row in the panel to get right. There is no quote,
    // nothing to navigate to, and the honest answer is that nothing was found
    // — not a failed search and not a shrug.
    const findings = buildFindings(
      [claim({ text: 'Likely inflammatory arthropathy.', status: 'unsupported' })],
      [],
      sources,
      NOTE,
    );

    expect(findings[0]!.source.status).toBe('no-quote');
    expect(findings[0]!.source.sourceId).toBeNull();
  });

  it('reports a quote that is in none of the sources as unmatched', () => {
    const findings = buildFindings(
      [claim({ text: 'Something.', status: 'contradicted', evidence: 'the patient owns three cats' })],
      [],
      sources,
      NOTE,
    );
    expect(findings[0]!.source.status).toBe('unmatched');
  });

  it('locates the affected note passage when it appears once', () => {
    const findings = buildFindings(
      [claim({ text: 'Likely inflammatory arthropathy.', status: 'unsupported' })],
      [],
      sources,
      NOTE,
    );

    expect(findings[0]!.inNote.status).toBe('located');
    const located = findings[0]!.inNote as { status: 'located'; range: { start: number; end: number } };
    expect(NOTE.slice(located.range.start, located.range.end)).toBe('Likely inflammatory arthropathy.');
  });

  it('refuses to choose when the note says the same thing twice', () => {
    const repeated = `${NOTE}\n\nAddendum\nLikely inflammatory arthropathy.`;
    const findings = buildFindings(
      [claim({ text: 'Likely inflammatory arthropathy.', status: 'unsupported' })],
      [],
      sources,
      repeated,
    );

    expect(findings[0]!.inNote.status).toBe('ambiguous');
  });

  it('does not claim to have located an omission in the note', () => {
    const findings = buildFindings(
      [],
      [{ summary: 'Penicillin allergy discussed.', quote: 'allergic to penicillin', category: 'allergy' }],
      sources,
      NOTE,
    );
    expect(findings[0]!.inNote.status).toBe('unlocated');
    expect(findings[0]!.source.sourceId).toBe('transcript');
    expect(findings[0]!.category).toBe('allergy');
  });

  it('gives the same finding the same id across two checks', () => {
    const once = buildFindings(
      [claim({ text: 'Likely inflammatory arthropathy.', status: 'unsupported' })],
      [],
      sources,
      NOTE,
    );
    // A second run that returns the findings in a different order.
    const twice = buildFindings(
      [
        claim({ text: 'Another line.', status: 'unsupported' }),
        claim({ text: 'Likely inflammatory arthropathy.', status: 'unsupported' }),
      ],
      [],
      sources,
      NOTE,
    );

    const same = twice.find((f) => f.statement === 'Likely inflammatory arthropathy.')!;
    expect(same.id).toBe(once[0]!.id);
  });
});

describe('locateInNote', () => {
  it('finds nothing when the model paraphrased the note', () => {
    expect(locateInNote('The patient has an inflamed knee joint.', NOTE).status).toBe('unlocated');
  });
});

describe('review marks', () => {
  const findings = buildFindings(
    [
      claim({ text: 'Likely inflammatory arthropathy.', status: 'unsupported' }),
      claim({ text: 'Ibuprofen 400 mg three times daily.', status: 'unsupported' }),
    ],
    [{ summary: 'Penicillin allergy discussed.', quote: 'allergic to penicillin', category: 'allergy' }],
    sources,
    NOTE,
  );

  it('counts what a person reviewed separately from what the check concluded', () => {
    let marks: ReadonlyMap<string, ReviewMark> = new Map();
    expect(reviewProgress(findings, marks)).toEqual({ total: 3, reviewed: 0, open: 3 });

    marks = markReviewed(marks, findings[0]!);
    expect(reviewProgress(findings, marks)).toEqual({ total: 3, reviewed: 1, open: 2 });
  });

  it('lets a mark be taken back', () => {
    let marks: ReadonlyMap<string, ReviewMark> = markReviewed(new Map(), findings[0]!);
    marks = clearMark(marks, findings[0]!.id);
    expect(reviewProgress(findings, marks).reviewed).toBe(0);
  });

  it('keeps a mark when a different part of the note was edited', () => {
    const claimFinding = findings.find((f) => f.statement === 'Likely inflammatory arthropathy.')!;
    const marks = markReviewed(new Map(), claimFinding);

    const editedElsewhere = NOTE.replace('Review in one week.', 'Review in two weeks.');
    expect(marksAfterNoteEdit(marks, editedElsewhere).has(claimFinding.id)).toBe(true);
  });

  it('drops a mark when the line it was about was corrected', () => {
    const claimFinding = findings.find((f) => f.statement === 'Likely inflammatory arthropathy.')!;
    const marks = markReviewed(new Map(), claimFinding);

    const corrected = NOTE.replace(
      'Likely inflammatory arthropathy.',
      'Likely mechanical knee pain.',
    );
    expect(marksAfterNoteEdit(marks, corrected).has(claimFinding.id)).toBe(false);
  });

  it('drops an omission mark on any edit', () => {
    // An omission is a claim about the whole note. Any edit can be the one
    // that documents it, so a stale "reviewed" would say the clinician
    // checked something they have not seen since.
    const omission = findings.find((f) => f.kind === 'omission')!;
    const marks = markReviewed(new Map(), omission);
    const edited = NOTE.replace('Review in one week.', 'Review in two weeks.');
    expect(marksAfterNoteEdit(marks, edited).has(omission.id)).toBe(false);
  });
});

describe('changedHeadings', () => {
  it('names only the section that moved', () => {
    const after = NOTE.replace('Review in one week.', 'Review in two weeks.');
    expect(changedHeadings(NOTE, after, HEADINGS)).toEqual(['Plan']);
  });

  it('reports a stray edit outside the section that was asked for', () => {
    const after = NOTE.replace('Review in one week.', 'Review in two weeks.').replace(
      'No fever.',
      'No fever or chills.',
    );
    expect(changedHeadings(NOTE, after, HEADINGS)).toEqual(['Subjective', 'Plan']);
  });

  it('does not report a re-wrapped paragraph as a change', () => {
    const after = NOTE.replace(
      'Ibuprofen 400 mg three times daily. Review in one week.',
      'Ibuprofen 400 mg three times daily.\nReview in one week.',
    );
    expect(changedHeadings(NOTE, after, HEADINGS)).toEqual([]);
  });

  it('says nothing when neither side has the headings at all', () => {
    expect(changedHeadings('free prose', 'other free prose', HEADINGS)).toEqual([]);
  });

  it('recognises a decorated heading', () => {
    const decorated = NOTE.replace('Plan', '**Plan:**');
    const after = decorated.replace('Review in one week.', 'Review in two weeks.');
    expect(changedHeadings(decorated, after, HEADINGS)).toEqual(['Plan']);
  });
});

describe('insertIntoSection', () => {
  it('adds the line to the chosen section and touches nothing else', () => {
    const after = insertIntoSection(NOTE, 'Subjective', 'Allergic to penicillin.', HEADINGS);

    expect(changedHeadings(NOTE, after, HEADINGS)).toEqual(['Subjective']);
    expect(after).toContain('No fever.\nAllergic to penicillin.');
    // Every other section byte-for-byte.
    expect(after.slice(after.indexOf('Objective'))).toBe(NOTE.slice(NOTE.indexOf('Objective')));
  });

  it('adds to the last section without leaving it dangling', () => {
    const after = insertIntoSection(NOTE, 'Plan', 'Avoid penicillin.', HEADINGS);
    expect(after.endsWith('Review in one week.\nAvoid penicillin.')).toBe(true);
  });

  it('does not float the line into the gap before the next heading', () => {
    const spaced = NOTE.replace('Review in one week.', 'Review in one week.\n\n');
    const after = insertIntoSection(spaced, 'Assessment', 'Consider gout.', HEADINGS);
    expect(after).toContain('Likely inflammatory arthropathy.\nConsider gout.\n\nPlan');
  });

  it('leaves the note alone when the section is not in it', () => {
    expect(insertIntoSection(NOTE, 'History', 'Something.', HEADINGS)).toBe(NOTE);
  });

  it('leaves the note alone when there is nothing to add', () => {
    expect(insertIntoSection(NOTE, 'Plan', '   ', HEADINGS)).toBe(NOTE);
  });
});
