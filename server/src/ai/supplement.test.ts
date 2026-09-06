import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SUPPLEMENT_CHARS,
  NO_INVENTION_CLAUSE,
  SUPPLEMENT_KINDS,
  readSupplement,
  supplementToPrompt,
  validateSupplementBody,
} from './supplement.js';
import { AI_FUNCTIONS } from './registry.js';

describe('readSupplement', () => {
  it('reads a dictation and its kind', () => {
    const { supplement, error } = readSupplement({
      supplement: { body: '  Chest clear.  ', kind: 'finding' },
    });
    assert.equal(error, null);
    assert.deepEqual(supplement, { body: 'Chest clear.', kind: 'finding' });
  });

  it('requires a kind rather than defaulting one', () => {
    // Which of the two this is decides whether its content may become a
    // clinical claim. A default would move that decision away from the
    // clinician who dictated it and into this file.
    assert.match(
      readSupplement({ supplement: { body: 'Chest clear.' } }).error ?? '',
      /supplement\.kind must be one of/,
    );
    assert.match(
      readSupplement({ supplement: { body: 'x', kind: 'note' } }).error ?? '',
      /supplement\.kind must be one of/,
    );
  });

  it('refuses an empty or missing dictation', () => {
    assert.match(readSupplement({}).error ?? '', /a supplement is required/);
    assert.match(
      readSupplement({ supplement: { body: '   ', kind: 'finding' } }).error ?? '',
      /no text/,
    );
  });

  it('is bounded, because it is rendered into a prompt', () => {
    const long = 'a'.repeat(MAX_SUPPLEMENT_CHARS + 1);
    assert.match(
      readSupplement({ supplement: { body: long, kind: 'finding' } }).error ?? '',
      /at most/,
    );
  });

  it('is the same check validateSupplementBody applies', () => {
    assert.equal(validateSupplementBody({ supplement: { body: 'x', kind: 'finding' } }), null);
    assert.match(validateSupplementBody({}) ?? '', /required/);
  });
});

describe('supplementToPrompt', () => {
  it('carries the no-invention clause whatever the kind or scope', () => {
    for (const kind of SUPPLEMENT_KINDS) {
      for (const section of ['Objective', null]) {
        const prompt = supplementToPrompt({ body: 'text', kind }, section);
        assert.ok(
          prompt.includes(NO_INVENTION_CLAUSE),
          `${kind}/${section} rendered without the no-invention clause`,
        );
      }
    }
  });

  it('names the specific way this feature could invent', () => {
    // A dictated examination sits in a shape a model knows how to finish, and
    // every one of those completions would be a normal finding nobody made.
    assert.match(NO_INVENTION_CLAUSE, /do not complete the rest of it/i);
    assert.match(NO_INVENTION_CLAUSE, /are not normal, they are absent/);
    assert.match(NO_INVENTION_CLAUSE, /hedges as hedges/);
  });

  it('tells the model a finding is source material it may assert', () => {
    const prompt = supplementToPrompt({ body: 'Swelling over the lateral malleolus.', kind: 'finding' }, 'Objective');
    assert.match(prompt, /CLINICAL FINDINGS/);
    assert.match(prompt, /same footing as the transcript/);
    assert.match(prompt, /section titled "Objective"/);
  });

  it('tells the model an instruction is never a clinical fact', () => {
    // The failure this prevents: "say the chest was clear" becoming a note
    // that asserts the chest was clear, whose only evidence is the request.
    const prompt = supplementToPrompt({ body: 'say the chest was clear', kind: 'instruction' }, null);
    assert.match(prompt, /INSTRUCTION/);
    assert.match(prompt, /never what is true/);
    assert.match(prompt, /must not write it as one/);
  });

  it('demands the other sections come back untouched', () => {
    const prompt = supplementToPrompt({ body: 'x', kind: 'finding' }, 'Objective');
    assert.match(prompt, /character for character/);
  });

  it('asks for contradictions to be reported rather than resolved', () => {
    const prompt = supplementToPrompt({ body: 'x', kind: 'finding' }, 'Objective');
    assert.match(prompt, /CONTRADICTS:/);
    assert.match(prompt, /do not silently resolve/);
  });
});

describe('the apply-supplement function', () => {
  const spec = AI_FUNCTIONS['apply-supplement']!;

  it('requires encounter consent, like every function that sends encounter content', () => {
    assert.equal(spec.requiresEncounterConsent, true);
  });

  it('is not a clinical-boundary function: it documents, it does not diagnose', () => {
    assert.notEqual(spec.clinical, true);
  });

  it('refuses a request with no note', () => {
    assert.match(spec.validate!({ supplement: { body: 'x', kind: 'finding' } }) ?? '', /a note is required/);
  });

  it('refuses a request with no supplement', () => {
    assert.match(spec.validate!({ note: 'Objective:\nx' }) ?? '', /a supplement is required/);
  });

  it('sends the transcript alongside, so the dictation is a source and not a replacement', () => {
    const message = spec.buildUserMessage({
      note: 'Objective:\nNot documented.',
      transcript: "clinician i'll have a proper look at it now",
      supplement: { body: 'Swelling over the lateral malleolus.', kind: 'finding' },
      section: 'Objective',
    });
    assert.match(String(message), /Transcript of the visit/);
    assert.match(String(message), /proper look at it now/);
    assert.match(String(message), /Swelling over the lateral malleolus/);
  });

  it('says so plainly when a note has no transcript to check against', () => {
    const message = spec.buildUserMessage({
      note: 'Objective:\nx',
      supplement: { body: 'y', kind: 'finding' },
    });
    assert.match(String(message), /No transcript is stored/);
  });

  it('returns nothing to send when the supplement is unusable', () => {
    // An empty message is how the route refuses before anything reaches the
    // gateway, rather than sending a prompt with a hole in it.
    assert.equal(spec.buildUserMessage({ note: 'x' }), '');
  });
});
