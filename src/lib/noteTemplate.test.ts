import { describe, it, expect } from 'vitest';
import {
  MAX_SECTIONS,
  SOAP_SECTIONS,
  orderedSections,
  parseSections,
  splitByHeadings,
  textForRole,
  validateSections,
  type TemplateSection,
} from './noteTemplate';

/**
 * The parser here is the load-bearing part. If it fails to find a heading the
 * section comes back empty, and an empty section in a clinical note does not
 * look like a bug — it looks like the clinician did not examine the patient.
 * So most of what is asserted below is about the ways a model actually varies
 * its output between runs.
 */

const PHYSIO: TemplateSection[] = [
  { heading: 'History', role: 'subjective' },
  { heading: 'Observation' },
  { heading: 'Objective Assessment', role: 'objective' },
  { heading: 'Impression', role: 'assessment' },
  { heading: 'Management Plan', role: 'plan' },
];

describe('parseSections', () => {
  it('reads a well-formed list', () => {
    const parsed = parseSections([
      { heading: 'History', instruction: 'What they told you', role: 'subjective' },
      { heading: 'Plan' },
    ]);
    expect(parsed).toEqual([
      { heading: 'History', instruction: 'What they told you', role: 'subjective' },
      { heading: 'Plan' },
    ]);
  });

  it('reads null for a template written before the column existed', () => {
    // Every existing row. These must keep behaving as fill-in templates rather
    // than becoming broken generation templates.
    expect(parseSections(null)).toBeNull();
    expect(parseSections(undefined)).toBeNull();
    expect(parseSections([])).toBeNull();
  });

  it('drops entries with no usable heading rather than inventing one', () => {
    expect(parseSections([{ heading: '  ' }, { heading: 'Plan' }, { instruction: 'orphan' }])).toEqual([
      { heading: 'Plan' },
    ]);
  });

  it('ignores a role it does not recognise', () => {
    // A role that survived would be silently unreadable by textForRole, so the
    // section would claim to feed billing and then not.
    expect(parseSections([{ heading: 'Plan', role: 'triage' }])).toEqual([{ heading: 'Plan' }]);
  });

  it('is not fooled by a JSON array of strings', () => {
    expect(parseSections(['Subjective', 'Plan'])).toBeNull();
  });
});

describe('validateSections', () => {
  it('accepts the built-in SOAP shape', () => {
    expect(validateSections([...SOAP_SECTIONS])).toEqual([]);
  });

  it('rejects duplicate headings, whatever the case', () => {
    const errors = validateSections([{ heading: 'Plan' }, { heading: 'plan' }]);
    expect(errors.join(' ')).toMatch(/appears twice/);
  });

  it('rejects two sections claiming the same role', () => {
    const errors = validateSections([
      { heading: 'Impression', role: 'assessment' },
      { heading: 'Diagnosis', role: 'assessment' },
    ]);
    expect(errors.join(' ')).toMatch(/both marked as the assessment/);
  });

  it('rejects a heading spanning two lines', () => {
    // The parser anchors on line starts, so a heading containing a newline can
    // never be matched — it would be accepted and then never found.
    expect(validateSections([{ heading: 'Plan\nand follow-up' }]).join(' ')).toMatch(/one line/);
  });

  it('rejects an empty template and an oversized one', () => {
    expect(validateSections([]).join(' ')).toMatch(/at least one section/);
    const many = Array.from({ length: MAX_SECTIONS + 1 }, (_, i) => ({ heading: `S${i}` }));
    expect(validateSections(many).join(' ')).toMatch(/at most/);
  });
});

describe('splitByHeadings', () => {
  const headings = PHYSIO.map((s) => s.heading);

  it('splits plain "Heading:" output', () => {
    const note = [
      'History:',
      'Two weeks of right shoulder pain.',
      '',
      'Observation:',
      'Guarding on abduction.',
      '',
      'Objective Assessment:',
      'ROM limited to 90 degrees.',
      '',
      'Impression:',
      'Rotator cuff tendinopathy.',
      '',
      'Management Plan:',
      'Eccentric loading, review in three weeks.',
    ].join('\n');

    const split = splitByHeadings(note, headings);
    expect(split.sections['History']).toBe('Two weeks of right shoulder pain.');
    expect(split.sections['Impression']).toBe('Rotator cuff tendinopathy.');
    expect(split.sections['Management Plan']).toBe('Eccentric loading, review in three weeks.');
    expect(split.missing).toEqual([]);
    expect(split.preamble).toBe('');
  });

  it('splits markdown-decorated and upper-cased headings', () => {
    // Three spellings the same model produces on different runs of the same
    // prompt. Accepting only one of them loses whole sections.
    const note = ['## History', 'Cough.', '', '**Impression:**', 'URTI.', '', 'MANAGEMENT PLAN:', 'Fluids.'].join('\n');

    const split = splitByHeadings(note, headings);
    expect(split.sections['History']).toBe('Cough.');
    expect(split.sections['Impression']).toBe('URTI.');
    expect(split.sections['Management Plan']).toBe('Fluids.');
    expect(split.missing).toEqual(['Observation', 'Objective Assessment']);
  });

  it('accepts the colon on either side of the bold markers', () => {
    // `**Plan:**` and `**Plan**:` both come out of the same model. Whichever
    // one is not handled leaves a stray `**` at the head of the section.
    for (const spelling of ['**History:**', '**History**:', '__History__:', '### History']) {
      const split = splitByHeadings(`${spelling}\nCough.`, ['History']);
      expect(split.sections['History'], spelling).toBe('Cough.');
    }
  });

  it('does not split on a heading word used mid-sentence', () => {
    const note = ['History:', 'The plan discussed with the patient was rest.', '', 'Management Plan:', 'Rest.'].join('\n');
    const split = splitByHeadings(note, headings);
    expect(split.sections['History']).toBe('The plan discussed with the patient was rest.');
    expect(split.sections['Management Plan']).toBe('Rest.');
  });

  it('prefers the longest matching heading when one is a prefix of another', () => {
    // The case that actually needs the longest-first ordering. With "Plan"
    // tried first the match succeeds on the first four characters, " of care:"
    // is swallowed into the body, and the section is filed under the wrong
    // heading while looking perfectly well-formed.
    //
    // A suffix pair ("Assessment" / "Objective Assessment") does NOT exercise
    // this — the engine fails the short alternative at the line start and
    // backtracks on its own — so it is not a substitute for this case.
    const split = splitByHeadings('Plan of care:\nEccentric loading.', ['Plan', 'Plan of care']);
    expect(split.sections['Plan of care']).toBe('Eccentric loading.');
    expect(split.sections['Plan']).toBeUndefined();
  });

  it('still resolves a heading that is a suffix of another', () => {
    const split = splitByHeadings('Objective Assessment:\nROM 90 degrees.', [
      'Assessment',
      'Objective Assessment',
    ]);
    expect(split.sections['Objective Assessment']).toBe('ROM 90 degrees.');
    expect(split.sections['Assessment']).toBeUndefined();
  });

  it('keeps text the model wrote before any heading', () => {
    const split = splitByHeadings('Here is the note you asked for.\n\nHistory:\nCough.', headings);
    expect(split.preamble).toBe('Here is the note you asked for.');
    expect(split.sections['History']).toBe('Cough.');
  });

  it('reports every heading missing when the model ignores the structure', () => {
    // The case that must never render as a set of tidy empty sections. The
    // caller falls back to the raw text on this signal.
    const split = splitByHeadings('The patient is well and needs no follow-up.', headings);
    expect(split.sections).toEqual({});
    expect(split.preamble).toBe('The patient is well and needs no follow-up.');
    expect(split.missing).toEqual(headings);
  });

  it('joins a heading the model restated part-way through', () => {
    const split = splitByHeadings('History:\nCough.\n\nHistory:\nAlso fever.', ['History']);
    expect(split.sections['History']).toBe('Cough.\n\nAlso fever.');
  });

  it('handles regex metacharacters in a heading', () => {
    // "Assessment (impression)" would otherwise compile into a capture group
    // and match nothing.
    const split = splitByHeadings('Assessment (impression):\nURTI.', ['Assessment (impression)']);
    expect(split.sections['Assessment (impression)']).toBe('URTI.');
  });

  it('does not open a section on a line that only starts with the heading letters', () => {
    // The reproduction: "Plantar fasciitis" at line start used to become a Plan
    // heading whose text was "tar fasciitis, right." — and the real plan below
    // it was appended to that.
    const note = [
      'Assessment:',
      'Plantar fasciitis, right.',
      '',
      'Plan:',
      'Stretching, NSAIDs.',
    ].join('\n');
    const split = splitByHeadings(note, ['Assessment', 'Plan']);
    expect(split.sections['Assessment']).toBe('Plantar fasciitis, right.');
    expect(split.sections['Plan']).toBe('Stretching, NSAIDs.');

    const bare = splitByHeadings('Plantar fasciitis, right.\n\nStretching, NSAIDs.', ['Assessment', 'Plan']);
    expect(bare.sections).toEqual({});
    expect(bare.preamble).toBe('Plantar fasciitis, right.\n\nStretching, NSAIDs.');
  });

  it('does not read "Plan to ..." or "Objective findings ..." at line start as headings', () => {
    const note = ['Assessment:', 'Sprain.', 'Plan to review in a week.', 'Objective findings are stable.'].join('\n');
    const split = splitByHeadings(note, ['Assessment', 'Plan', 'Objective']);
    expect(Object.keys(split.sections)).toEqual(['Assessment']);
    expect(split.sections['Assessment']).toBe('Sprain.\nPlan to review in a week.\nObjective findings are stable.');
  });

  it('still reads a heading that stands alone on its line, decorated or not', () => {
    for (const spelling of ['Plan', 'PLAN', '## Plan', '**Plan**', '__Plan__', '  Plan  ', 'Plan :']) {
      const split = splitByHeadings(`Assessment:\nSprain.\n${spelling}\nRest.`, ['Assessment', 'Plan']);
      expect(split.sections['Plan'], spelling).toBe('Rest.');
      expect(split.sections['Assessment'], spelling).toBe('Sprain.');
    }
  });

  it('reads Windows line endings', () => {
    const split = splitByHeadings('Assessment:\r\nSprain.\r\nPlan\r\nRest.\r\n', ['Assessment', 'Plan']);
    expect(split.sections['Assessment']).toBe('Sprain.');
    expect(split.sections['Plan']).toBe('Rest.');
  });

  it('returns everything as preamble for an empty heading list', () => {
    const split = splitByHeadings('Some text.', []);
    expect(split.preamble).toBe('Some text.');
  });
});

describe('textForRole', () => {
  it('finds the section tagged with a role under a non-SOAP heading', () => {
    const split = splitByHeadings('Impression:\nTendinopathy.\n\nManagement Plan:\nLoading.', PHYSIO.map((s) => s.heading));
    expect(textForRole(PHYSIO, split, 'assessment')).toBe('Tendinopathy.');
    expect(textForRole(PHYSIO, split, 'plan')).toBe('Loading.');
  });

  it('returns empty rather than guessing when no section claims the role', () => {
    // Filing "Observation" under objective because it sounds close is how the
    // wrong text ends up on a claim.
    const sections: TemplateSection[] = [{ heading: 'Observation' }];
    const split = splitByHeadings('Observation:\nGuarding.', ['Observation']);
    expect(textForRole(sections, split, 'objective')).toBe('');
  });
});

describe('orderedSections', () => {
  it('keeps template order and records omitted sections as empty', () => {
    const split = splitByHeadings('Management Plan:\nLoading.\n\nHistory:\nPain.', PHYSIO.map((s) => s.heading));
    expect(orderedSections(PHYSIO, split)).toEqual([
      { heading: 'History', text: 'Pain.' },
      { heading: 'Observation', text: '' },
      { heading: 'Objective Assessment', text: '' },
      { heading: 'Impression', text: '' },
      { heading: 'Management Plan', text: 'Loading.' },
    ]);
  });
});

describe('the SOAP default', () => {
  it('is a valid template and round-trips through the parser', () => {
    // The default has to survive its own parser, or a note generated with no
    // template selected comes back as one unsplit block.
    expect(validateSections([...SOAP_SECTIONS])).toEqual([]);

    const note = SOAP_SECTIONS.map((s) => `${s.heading}:\nText for ${s.heading}.`).join('\n\n');
    const split = splitByHeadings(note, SOAP_SECTIONS.map((s) => s.heading));
    expect(split.missing).toEqual([]);
    expect(textForRole(SOAP_SECTIONS, split, 'plan')).toBe('Text for Plan.');
  });

  it('matches the headings the server renders', async () => {
    // The prompt is built on the server (server/src/ai/sections.ts) and the
    // answer is split here. The two only meet at these strings, so a rename on
    // one side has to fail on the other rather than quietly producing a note
    // whose every section is empty.
    const { SOAP_SECTIONS: serverSoap } = await import('../../server/src/ai/sections.js');
    expect(serverSoap.map((s) => s.heading)).toEqual(SOAP_SECTIONS.map((s) => s.heading));
  });
});
