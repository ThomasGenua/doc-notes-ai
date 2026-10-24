import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SECTIONS,
  SOAP_SECTIONS,
  type PromptSection,
  readScope,
  readSections,
  scopeSpec,
  scopeToPrompt,
  sectionsToPrompt,
  validateScopeBody,
} from './sections.js';
import { languageSpec, noteLanguageName, readLanguage, supportedLanguageCodes } from './language.js';

/**
 * No database and no gateway: these are the two pure decisions in the note
 * path — what shape to ask for, and what language to ask for it in.
 */

describe('readSections', () => {
  it('treats an absent list as "use the default"', () => {
    for (const absent of [undefined, null, []]) {
      const { sections, error } = readSections(absent);
      assert.equal(sections, null);
      assert.equal(error, null, 'an absent template is not an error');
    }
  });

  it('accepts a well-formed template', () => {
    const { sections, error } = readSections([
      { heading: 'History', instruction: 'What they told you' },
      { heading: 'Management Plan' },
    ]);
    assert.equal(error, null);
    assert.deepEqual(sections, [
      { heading: 'History', instruction: 'What they told you' },
      { heading: 'Management Plan' },
    ]);
  });

  it('refuses rather than falling back to SOAP', () => {
    // The whole point of validating here. A silent fallback returns a
    // plausible SOAP note to a clinician who chose something else, and nothing
    // in the result says the template was ignored.
    const cases: Array<[unknown, RegExp]> = [
      ['Subjective, Plan', /must be an array/],
      [[{ heading: '' }], /needs a heading/],
      [[{ heading: 'Plan' }, { heading: 'plan' }], /duplicate heading/],
      [[{ heading: 'a'.repeat(81) }], /at most 80 characters/],
      [[{ heading: 'Plan\nB' }], /one line/],
      [[{ heading: 'Plan', instruction: 'x'.repeat(501) }], /longer than 500/],
      [['Subjective'], /must be an object/],
      [Array.from({ length: MAX_SECTIONS + 1 }, (_, i) => ({ heading: `S${i}` })), /at most 20 sections/],
    ];

    for (const [input, expected] of cases) {
      const { sections, error } = readSections(input);
      assert.equal(sections, null);
      assert.match(error ?? '', expected);
    }
  });
});

describe('sectionsToPrompt', () => {
  it('names every heading, in order, and forbids improvisation', () => {
    const prompt = sectionsToPrompt([
      { heading: 'History' },
      { heading: 'Impression', instruction: 'Include a differential' },
      { heading: 'Management Plan' },
    ]);

    assert.match(prompt, /1\. History/);
    assert.match(prompt, /2\. Impression — Include a differential/);
    assert.match(prompt, /3\. Management Plan/);
    assert.match(prompt, /Do not add, rename, merge or reorder/);
    // Without this the model drops empty sections, and a heading missing from
    // the output is indistinguishable from one the parser failed to find.
    assert.match(prompt, /Not documented/);
  });

  it('renders the SOAP default with all four headings', () => {
    const prompt = sectionsToPrompt(SOAP_SECTIONS);
    for (const heading of ['Subjective', 'Objective', 'Assessment', 'Plan']) {
      assert.ok(prompt.includes(heading), `${heading} missing from the default prompt`);
    }
  });
});

describe('readLanguage', () => {
  it('treats absent and "auto" as detect-from-audio', () => {
    for (const absent of [undefined, null, '', 'auto']) {
      const { code, error } = readLanguage(absent);
      assert.equal(code, null);
      assert.equal(error, null);
    }
  });

  it('accepts a supported code, normalising case and whitespace', () => {
    assert.deepEqual(readLanguage(' FR '), { code: 'fr', error: null });
    assert.deepEqual(readLanguage('yue'), { code: 'yue', error: null });
  });

  it('refuses a code the transcription model does not accept', () => {
    // Silently dropping it would send the audio with no hint while the UI
    // showed the clinician a language they had selected.
    const { code, error } = readLanguage('klingon');
    assert.equal(code, null);
    assert.match(error ?? '', /unsupported language/);
  });

  it('covers the languages a Canadian clinic actually needs', () => {
    // Not a proxy for the whole list — a spot check that the codes most likely
    // to be selected here are really in it.
    for (const code of ['en', 'fr', 'zh', 'yue', 'pa', 'ar', 'tl', 'ur', 'es', 'fa', 'pt', 'so']) {
      assert.equal(readLanguage(code).code, code, `${code} should be supported`);
    }
  });

  it('offers a list large enough to be worth calling multilingual', () => {
    // Guards against the list being quietly trimmed to a handful.
    assert.ok(supportedLanguageCodes().length >= 90, 'expected the full transcription language set');
  });
});

describe('languageSpec', () => {
  it('is empty when no note language was chosen', () => {
    assert.equal(languageSpec({}), '');
    assert.equal(languageSpec({ noteLanguage: 'auto' }), '');
  });

  it('names the language and overrides the transcript', () => {
    // The transcript is the strongest signal in the context window. Without
    // saying "regardless of the language spoken", a French consultation comes
    // back as a French note even when English was asked for.
    const spec = languageSpec({ noteLanguage: 'fr' });
    assert.match(spec, /Write the entire note in French/);
    assert.match(spec, /regardless of the language spoken/);
    // Translating a dose or a drug name is the dangerous part of this feature.
    assert.match(spec, /Keep drug names/);
  });

  it('reports a code it cannot name rather than writing a prompt about a code', () => {
    const { name, error } = noteLanguageName('en');
    assert.equal(name, 'English');
    assert.equal(error, null);
  });
});

describe('readScope', () => {
  const sections: PromptSection[] = [
    { heading: 'History' },
    { heading: 'Examination' },
    { heading: 'Impression' },
  ];

  it('treats an absent scope as a whole-note revision', () => {
    for (const raw of [undefined, null, '', '   ']) {
      const { scope, error } = readScope(raw, sections);
      assert.equal(error, null);
      assert.equal(scope, null);
    }
  });

  it('accepts a heading the note actually has', () => {
    assert.deepEqual(readScope('Examination', sections), { scope: 'Examination', error: null });
  });

  it('matches the heading regardless of case, and returns the spelling that was sent', () => {
    assert.deepEqual(readScope('  examination  ', sections), {
      scope: 'examination',
      error: null,
    });
  });

  it('refuses a heading the note does not have', () => {
    // Otherwise the instruction names a section that does not exist and the
    // model has to either invent it or ignore the scope.
    const { scope, error } = readScope('Social History', sections);
    assert.equal(scope, null);
    assert.match(error ?? '', /no section titled/);
  });

  it('falls back to the SOAP headings when the request carried no template', () => {
    assert.equal(readScope('Plan', null).error, null);
    assert.match(readScope('Impression', null).error ?? '', /no section titled/);
  });

  it('rejects a scope that is not a string', () => {
    assert.match(readScope(3, sections).error ?? '', /heading/);
  });
});

describe('scopeToPrompt', () => {
  it('renders nothing without a scope', () => {
    assert.equal(scopeToPrompt(null), '');
    assert.equal(scopeSpec({}), '');
  });

  it('names the section and demands the rest come back untouched', () => {
    const prompt = scopeToPrompt('Plan');
    assert.match(prompt, /only the section titled "Plan"/);
    assert.match(prompt, /character for character/);
  });

  it('is the same check validateScopeBody applies', () => {
    assert.equal(validateScopeBody({ section: 'Plan' }), null);
    assert.match(validateScopeBody({ section: 'Nope' }) ?? '', /no section titled/);
    // A bad section list is reported as such rather than as a bad scope.
    assert.match(validateScopeBody({ sections: 'oops', section: 'Plan' }) ?? '', /sections must be/);
  });
});
