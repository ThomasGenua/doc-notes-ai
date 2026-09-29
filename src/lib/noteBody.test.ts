import { describe, expect, it } from 'vitest';
import {
  GENERIC_NOTE_HEADINGS,
  noteBodyTextForRole,
  reviewedTextForRole,
  splitNoteBody,
  type NoteBody,
} from './noteBody';

const SOAP = [
  'Subjective:',
  'Three days of right heel pain, worse on first steps. Suspects plantar fasciitis.',
  '',
  'Objective:',
  'Tender at the medial calcaneal tubercle.',
  '',
  'Assessment:',
  'Plantar fasciitis, right.',
  '',
  'Plan:',
  'Stretching, NSAIDs. Plan to review in six weeks.',
].join('\n');

const PROBLEM_ORIENTED = [
  'Reason for Visit:',
  'Diabetes review and a sore heel.',
  '',
  'Findings:',
  'HbA1c 7.1. Heel tender.',
  '',
  'Problems and Plans:',
  'Plantar fasciitis',
  'Stretching and a heel cup.',
  'Plan: review in six weeks.',
  '',
  'Type 2 diabetes',
  'Continue metformin.',
  '',
  'Follow-up and Safety-netting:',
  'Return if the pain spreads. Book in six weeks.',
].join('\n');

const PROBLEM_ORIENTED_HEADINGS = [
  { heading: 'Reason for Visit', text: 'AI text that has since been edited' },
  { heading: 'Findings', text: '' },
  { heading: 'Problems and Plans', text: '' },
  { heading: 'Follow-up and Safety-netting', text: '' },
];

const HEI = [
  'History:',
  'Two weeks of shoulder pain.',
  '',
  'Examination:',
  'Painful arc 60 to 120 degrees.',
  '',
  'Impression:',
  'Rotator cuff tendinopathy.',
  '',
  'Plan:',
  'Eccentric loading.',
].join('\n');

const HEI_HEADINGS = ['History', 'Examination', 'Impression', 'Plan'].map((heading) => ({ heading, text: '' }));

/** Every whitespace-separated word of the note, minus the heading tokens themselves. */
function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

function rendered(body: NoteBody): string {
  return [body.preamble, ...body.sections.map((s) => `${s.heading}\n${s.text}`)].join('\n');
}

function expectEveryWordKept(note: string, body: NoteBody, headings: readonly string[]) {
  const headingWords = new Set(headings.flatMap((h) => words(h.toLowerCase())));
  const out = rendered(body);
  for (const word of words(note)) {
    const bare = word.replace(/:$/, '');
    if (headingWords.has(bare.toLowerCase()) && word.endsWith(':')) continue;
    expect(out, `missing "${word}"`).toContain(word);
  }
}

describe('splitNoteBody', () => {
  it('splits a plain SOAP note at its headings and gives the built-in roles', () => {
    const body = splitNoteBody(SOAP);
    expect(body.structured).toBe(true);
    expect(body.preamble).toBe('');
    expect(body.sections.map((s) => [s.heading, s.role])).toEqual([
      ['Subjective', 'subjective'],
      ['Objective', 'objective'],
      ['Assessment', 'assessment'],
      ['Plan', 'plan'],
    ]);
    expect(noteBodyTextForRole(body, 'assessment')).toBe('Plantar fasciitis, right.');
    expect(noteBodyTextForRole(body, 'plan')).toBe('Stretching, NSAIDs. Plan to review in six weeks.');
  });

  it('does not start a Plan on "suspects plantar fasciitis", "Plantar fasciitis" or "Plan to ..."', () => {
    // The packet used to match the four SOAP words anywhere: "suspects
    // plantar fasciitis" started a Plan ("tar fasciitis") and the real plan was lost.
    const body = splitNoteBody(SOAP);
    expect(body.sections.find((s) => s.heading === 'Subjective')!.text).toContain('Suspects plantar fasciitis.');

    const lineStart = splitNoteBody('Assessment:\nPlantar fasciitis, right.\nPlan to review in six weeks.\n\nPlan:\nStretching.');
    expect(lineStart.sections.map((s) => s.heading)).toEqual(['Assessment', 'Plan']);
    expect(noteBodyTextForRole(lineStart, 'assessment')).toBe('Plantar fasciitis, right.\nPlan to review in six weeks.');
    expect(noteBodyTextForRole(lineStart, 'plan')).toBe('Stretching.');
  });

  it('splits a problem-oriented note at its stored headings and leaves "Plan:" inside a problem alone', () => {
    const body = splitNoteBody(PROBLEM_ORIENTED, PROBLEM_ORIENTED_HEADINGS);
    expect(body.sections.map((s) => [s.heading, s.role])).toEqual([
      ['Reason for Visit', 'subjective'],
      ['Findings', 'objective'],
      ['Problems and Plans', 'assessment'],
      ['Follow-up and Safety-netting', 'plan'],
    ]);
    const problems = body.sections[2]!.text;
    expect(problems).toContain('Plantar fasciitis');
    expect(problems).toContain('Plan: review in six weeks.');
    expect(problems).toContain('Type 2 diabetes');
    expect(noteBodyTextForRole(body, 'plan')).toBe('Return if the pain spreads. Book in six weeks.');
    expectEveryWordKept(PROBLEM_ORIENTED, body, PROBLEM_ORIENTED_HEADINGS.map((s) => s.heading));
  });

  it('recognises the built-in problem-oriented headings without stored ones', () => {
    const body = splitNoteBody(PROBLEM_ORIENTED);
    expect(body.sections.map((s) => s.heading)).toEqual([
      'Reason for Visit',
      'Findings',
      'Problems and Plans',
      'Plan', // the "Plan:" line inside a problem — relocated, never lost
      'Follow-up and Safety-netting',
    ]);
    expectEveryWordKept(PROBLEM_ORIENTED, body, GENERIC_NOTE_HEADINGS);
  });

  it('reads a History / Examination / Impression / Plan note at its stored headings, giving roles only to built-in ones', () => {
    const body = splitNoteBody(HEI, HEI_HEADINGS);
    expect(body.sections.map((s) => [s.heading, s.role])).toEqual([
      ['History', null],
      ['Examination', null],
      ['Impression', null],
      ['Plan', 'plan'],
    ]);
    // "Impression" sounds like an assessment and is not filed as one.
    expect(noteBodyTextForRole(body, 'assessment')).toBe('');
    expect(noteBodyTextForRole(body, 'plan')).toBe('Eccentric loading.');
    expectEveryWordKept(HEI, body, ['History', 'Examination', 'Impression', 'Plan']);
  });

  it('without stored headings, a note with a built-in heading is split only at built-in ones', () => {
    // "Plan" is a built-in heading, so History / Examination / Impression are not
    // treated as headings: they stay together, ahead of it, and nothing is lost.
    for (const stored of [undefined, null]) {
      const body = splitNoteBody(HEI, stored);
      expect(body.sections.map((s) => [s.heading, s.role])).toEqual([['Plan', 'plan']]);
      expect(body.preamble).toBe('History:\nTwo weeks of shoulder pain.\n\nExamination:\nPainful arc 60 to 120 degrees.\n\nImpression:\nRotator cuff tendinopathy.');
      expectEveryWordKept(HEI, body, ['Plan']);
    }
  });

  it('splits at the common custom headings only when no built-in heading is present', () => {
    const note = 'History:\nTwo weeks of shoulder pain.\n\nExamination:\nPainful arc.\n\nImpression:\nTendinopathy.';
    const body = splitNoteBody(note);
    expect(body.sections.map((s) => [s.heading, s.role])).toEqual([['History', null], ['Examination', null], ['Impression', null]]);
    expectEveryWordKept(note, body, ['History', 'Examination', 'Impression']);
  });

  it('keeps "Impression:" and "Examination:" lines inside the SOAP section that holds them', () => {
    // Splitting there would empty Assessment and Objective, and a referral would
    // then say "Assessment not specified" over a note that has one.
    const note = 'Subjective:\nCough.\n\nObjective:\nExamination: chest clear.\n\nAssessment:\nImpression: viral URTI.\n\nPlan:\nFluids.';
    const body = splitNoteBody(note);
    expect(body.sections.map((s) => s.heading)).toEqual(['Subjective', 'Objective', 'Assessment', 'Plan']);
    expect(noteBodyTextForRole(body, 'objective')).toBe('Examination: chest clear.');
    expect(noteBodyTextForRole(body, 'assessment')).toBe('Impression: viral URTI.');
  });

  it('keeps text before the first heading', () => {
    const body = splitNoteBody(`Seen with her daughter.\n\n${SOAP}`);
    expect(body.preamble).toBe('Seen with her daughter.');
    expect(body.sections).toHaveLength(4);
  });

  it('returns the whole text, unstructured, when no heading is recognised', () => {
    const note = 'Plantar fasciitis, right. Plan to stretch.\nReview in six weeks.';
    const body = splitNoteBody(note);
    expect(body.structured).toBe(false);
    expect(body.sections).toEqual([]);
    expect(body.preamble).toBe(note);
    expect(splitNoteBody('').structured).toBe(false);
    expect(splitNoteBody(null).preamble).toBe('');
  });

  it('falls back to the generic headings when the stored ones are no longer in the text', () => {
    // The clinician rewrote the note under SOAP headings; the stored headings
    // (from the template the AI used) match nothing.
    const body = splitNoteBody(SOAP, PROBLEM_ORIENTED_HEADINGS);
    expect(body.sections.map((s) => s.heading)).toEqual(['Subjective', 'Objective', 'Assessment', 'Plan']);
  });

  it('reads Windows line endings', () => {
    const body = splitNoteBody(SOAP.replace(/\n/g, '\r\n'));
    expect(body.sections.map((s) => s.heading)).toEqual(['Subjective', 'Objective', 'Assessment', 'Plan']);
    expect(noteBodyTextForRole(body, 'assessment')).toBe('Plantar fasciitis, right.');
    expect(body.sections.every((s) => !s.text.includes('\r'))).toBe(true);
  });

  it('accepts markdown-decorated headings and a heading alone on its line', () => {
    const body = splitNoteBody('**Assessment:**\nSprain.\n\n## Plan\nRest.');
    expect(noteBodyTextForRole(body, 'assessment')).toBe('Sprain.');
    expect(noteBodyTextForRole(body, 'plan')).toBe('Rest.');
  });

  it('keeps every word of every fixture', () => {
    expectEveryWordKept(SOAP, splitNoteBody(SOAP), GENERIC_NOTE_HEADINGS);
    expectEveryWordKept(HEI, splitNoteBody(HEI, HEI_HEADINGS), ['History', 'Examination', 'Impression', 'Plan']);
  });

  it('reads the edited plan, not anything stored beside the note', () => {
    // The point of the module: an edit to the plan is what a reader sees.
    const edited = SOAP.replace('Stretching, NSAIDs.', 'Stretching only — NSAIDs stopped after the GI upset.');
    expect(reviewedTextForRole(edited, null, 'plan')).toContain('NSAIDs stopped');
    expect(reviewedTextForRole(SOAP, null, 'plan')).not.toContain('NSAIDs stopped');
  });
});

describe('the server twin', () => {
  const server = import('../../server/src/clinical/note-body.js');

  it('recognises the same generic headings', async () => {
    expect([...(await server).GENERIC_NOTE_HEADINGS]).toEqual([...GENERIC_NOTE_HEADINGS]);
  });

  it('splits every fixture identically', async () => {
    const { splitNoteBody: serverSplit } = await server;
    const cases: Array<[string, unknown]> = [
      [SOAP, undefined],
      [SOAP.replace(/\n/g, '\r\n'), undefined],
      [PROBLEM_ORIENTED, PROBLEM_ORIENTED_HEADINGS],
      [PROBLEM_ORIENTED, undefined],
      [HEI, HEI_HEADINGS],
      [HEI, null],
      ['History:\nPain.\n\nExamination:\nTender.\n\nImpression:\nTendinopathy.', undefined],
      ['Subjective:\nCough.\n\nObjective:\nExamination: chest clear.\n\nAssessment:\nImpression: viral URTI.\n\nPlan:\nFluids.', undefined],
      [`Seen with her daughter.\n\n${SOAP}`, undefined],
      ['Plantar fasciitis, right.\nPlan to stretch.', undefined],
      ['**Assessment:**\nSprain.\n\n## Plan\nRest.', undefined],
      ['', undefined],
    ];
    for (const [note, stored] of cases) {
      expect(serverSplit(note, stored), note.slice(0, 40)).toEqual(splitNoteBody(note, stored));
    }
  });
});
