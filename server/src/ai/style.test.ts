import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_NOTE_STYLE,
  NOTE_FORMATS,
  NOTE_LENGTHS,
  PRESERVATION_CLAUSE,
  isDefaultStyle,
  readStyle,
  styleSpec,
  styleToPrompt,
  validateStyleBody,
  documentationRulesToPrompt,
} from './style.js';

describe('readStyle', () => {
  it('treats an absent style as neutral', () => {
    const { style, error } = readStyle({});
    assert.equal(error, null);
    assert.deepEqual(style, DEFAULT_NOTE_STYLE);
  });

  it('treats null as neutral, so a profile that predates the columns is not an error', () => {
    const { style, error } = readStyle({ noteLength: null, noteFormat: null });
    assert.equal(error, null);
    assert.deepEqual(style, DEFAULT_NOTE_STYLE);
  });

  it('reads the values it knows', () => {
    const { style, error } = readStyle({ noteLength: 'brief', noteFormat: 'bullets' });
    assert.equal(error, null);
    assert.deepEqual(style, { length: 'brief', format: 'bullets' });
  });

  it('rejects an unknown value rather than falling back', () => {
    // Silently substituting the default would return a standard-length note to
    // a clinician who asked for a brief one, with nothing saying so.
    assert.match(readStyle({ noteLength: 'terse' }).error ?? '', /noteLength/);
    assert.match(readStyle({ noteFormat: 'tables' }).error ?? '', /noteFormat/);
    assert.match(readStyle({ noteLength: 7 }).error ?? '', /noteLength/);
  });

  it('is the same check validateStyleBody applies', () => {
    assert.equal(validateStyleBody({ noteLength: 'brief' }), null);
    assert.match(validateStyleBody({ noteLength: 'terse' }) ?? '', /noteLength/);
  });
});

describe('approved documentation rules', () => {
  it('renders only closed presentation rules with the same preservation clause', () => {
    assert.equal(documentationRulesToPrompt(['Patient Jane Doe', 'Drop medication doses']), '');
    for (const id of ['bullets', 'prose', 'expand-vitals']) {
      const prompt = documentationRulesToPrompt([id]);
      assert.ok(prompt.includes(PRESERVATION_CLAUSE));
      assert.match(prompt, /section structure and language/);
    }
    assert.match(documentationRulesToPrompt(['expand-vitals']), /Do not expand ambiguous abbreviations/);
  });
});

describe('styleToPrompt', () => {
  it('renders nothing for the neutral style', () => {
    // The point of the neutral style: an untouched preference has to produce
    // the request this app sent before the feature existed, or the style evals
    // are measuring two changes at once.
    assert.equal(styleToPrompt(DEFAULT_NOTE_STYLE), '');
    assert.equal(styleSpec({}), '');
  });

  it('carries the preservation clause with every style it renders', () => {
    for (const length of NOTE_LENGTHS) {
      for (const format of NOTE_FORMATS) {
        const prompt = styleToPrompt({ length, format });
        if (length === 'standard' && format === 'mixed') {
          assert.equal(prompt, '', 'the neutral style renders nothing');
          continue;
        }
        assert.ok(
          prompt.includes(PRESERVATION_CLAUSE),
          `style ${length}/${format} rendered an instruction without the preservation clause`,
        );
      }
    }
  });

  it('names the categories that go missing first', () => {
    const prompt = styleToPrompt({ length: 'brief', format: 'mixed' });
    for (const needle of ['dose, route and frequency', 'pertinent negative', 'uncertainty', 'allergy']) {
      assert.ok(prompt.includes(needle), `preservation clause does not mention ${needle}`);
    }
  });

  it('resolves length against content in favour of content', () => {
    // The one sentence that decides what a model does when "be brief" and "keep
    // every dose" cannot both be satisfied.
    assert.ok(PRESERVATION_CLAUSE.includes('keep the fact and exceed the preference'));
  });

  it('asks for bullets and prose in the terms the model acts on', () => {
    assert.match(styleToPrompt({ length: 'standard', format: 'bullets' }), /bullet points/);
    assert.match(styleToPrompt({ length: 'standard', format: 'prose' }), /complete sentences/);
  });

  it('combines length and format without dropping either', () => {
    const prompt = styleToPrompt({ length: 'detailed', format: 'prose' });
    assert.match(prompt, /Write fully/);
    assert.match(prompt, /continuous prose/);
  });
});

describe('isDefaultStyle', () => {
  it('is true only for the neutral values', () => {
    assert.equal(isDefaultStyle(DEFAULT_NOTE_STYLE), true);
    assert.equal(isDefaultStyle({ length: 'brief', format: 'mixed' }), false);
    assert.equal(isDefaultStyle({ length: 'standard', format: 'prose' }), false);
  });
});
