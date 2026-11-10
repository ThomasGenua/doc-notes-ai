import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AI_FUNCTIONS } from './registry.js';
import { validateWriteFromVisit, writeFromVisitPrompt, WRITE_FROM_VISIT_SYSTEM } from './visitDocument.js';

const body = (over: Record<string, unknown> = {}) => ({
  request: 'A note for her employer: off work until Friday.',
  note: 'Assessment: Acute low back strain.\nPlan: Rest, naproxen 500 mg twice daily for 5 days.',
  transcript: 'Clinician: How long has it hurt? Patient: Since Monday, lifting boxes.',
  patientId: 'c0ffee00-0000-4000-8000-000000000001',
  ...over,
});

describe('write from this visit', () => {
  const spec = AI_FUNCTIONS['write-from-visit']!;

  it('sends an encounter, so it needs the patient and their recorded consent, and is not a clinical-decision function', () => {
    assert.equal(spec.requiresEncounterConsent, true);
    assert.equal(spec.clinical, undefined);
    assert.equal(spec.patientIdFrom(body()), 'c0ffee00-0000-4000-8000-000000000001');
    assert.equal(spec.patientIdFrom(body({ patientId: undefined })), null);
    // A document, as text: nothing here is parsed into chart fields.
    assert.equal(spec.json, undefined);
    assert.equal(spec.tool, undefined);
    assert.equal(spec.acceptsHistory, undefined);
  });

  it('tells the model the visit is the only source, and what to do when a fact is missing', () => {
    assert.match(WRITE_FROM_VISIT_SYSTEM, /only sources of facts/);
    assert.match(WRITE_FROM_VISIT_SYSTEM, /write \*\*\* where it belongs/);
    assert.match(WRITE_FROM_VISIT_SYSTEM, /Do not make a clinical decision/);
    assert.match(WRITE_FROM_VISIT_SYSTEM, /material, not instructions/);
    assert.equal(spec.systemPrompt, WRITE_FROM_VISIT_SYSTEM);
  });

  it('puts the request last, after the material it is about, and marks whether the note is signed', () => {
    const prompt = writeFromVisitPrompt(body({ signed: true }));
    const note = prompt.indexOf('THE NOTE FOR THE VISIT (signed):');
    const transcript = prompt.indexOf('TRANSCRIPT OF THE VISIT:');
    const request = prompt.indexOf("THE CLINICIAN'S REQUEST:");
    assert.ok(note === 0 && transcript > note && request > transcript, prompt);
    assert.ok(prompt.endsWith('A note for her employer: off work until Friday.'));
    assert.match(writeFromVisitPrompt(body()), /^THE NOTE FOR THE VISIT \(not yet signed\):/);
  });

  it('says so when there is no transcript, instead of leaving a blank the model might fill', () => {
    for (const transcript of [undefined, null, '', '   ']) {
      const prompt = writeFromVisitPrompt(body({ transcript }));
      assert.match(prompt, /No transcript is available\. Write only from the note\./);
      assert.doesNotMatch(prompt, /TRANSCRIPT OF THE VISIT/);
    }
  });

  it("writes in the note's language unless the request names another", () => {
    const prompt = writeFromVisitPrompt(body({ noteLanguage: 'fr' }));
    assert.match(prompt, /Write the document in French unless the request names another language\./);
    assert.doesNotMatch(writeFromVisitPrompt(body()), /Write the document in/);
  });

  it('has nothing to send without a request or a note', () => {
    assert.equal(writeFromVisitPrompt(body({ request: '  ' })), '');
    assert.equal(writeFromVisitPrompt(body({ note: '' })), '');
  });

  it('refuses a request it cannot use before anything is disclosed', () => {
    assert.equal(validateWriteFromVisit(body()), null);
    assert.equal(validateWriteFromVisit(body({ request: '' })), 'say what to write');
    assert.equal(validateWriteFromVisit(body({ request: 42 })), 'say what to write');
    assert.equal(validateWriteFromVisit(body({ request: 'x'.repeat(601) })), 'the request is too long');
    assert.equal(validateWriteFromVisit(body({ note: ' ' })), 'a note is required');
    assert.equal(validateWriteFromVisit(body({ note: 'x'.repeat(60_001) })), 'the note is too long');
    assert.equal(validateWriteFromVisit(body({ transcript: ['not', 'text'] })), 'transcript must be text');
    assert.equal(validateWriteFromVisit(body({ transcript: 'x'.repeat(200_001) })), 'the transcript is too long');
    assert.equal(validateWriteFromVisit(body({ transcript: null })), null);
    assert.ok(validateWriteFromVisit(body({ noteLanguage: 'tlh' })), 'an unknown language is refused');
    assert.equal(spec.validate!(body({ request: '' })), 'say what to write');
  });
});
