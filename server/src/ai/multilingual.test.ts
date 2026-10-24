import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSpokenLanguage, readLanguage } from './language.js';
import { AI_FUNCTIONS } from './registry.js';
import { validateInstructionTranslation } from './instructionTranslation.js';

test('mixed is an input mode, never a single-language hint or note output language', () => {
  assert.deepEqual(readSpokenLanguage('mul'), { code: null, mixed: true, error: null });
  assert.deepEqual(readSpokenLanguage('es'), { code: 'es', mixed: false, error: null });
  assert.deepEqual(readSpokenLanguage(null), { code: null, mixed: false, error: null });
  assert.ok(readLanguage('mul').error);
  assert.ok(readSpokenLanguage('made-up').error);
});

test('translation requires a named, consented patient and accepts every requested output language', () => {
  const spec = AI_FUNCTIONS['translate-patient-instructions'];
  assert.ok(spec);
  assert.equal(spec.requiresEncounterConsent, true);
  assert.equal(spec.patientIdFrom({ patientId: 'patient-a' }), 'patient-a');
  assert.equal(spec.patientIdFrom({}), null);
  for (const targetLanguage of ['en', 'es', 'fr', 'pt', 'zh', 'ja', 'it']) {
    assert.equal(validateInstructionTranslation({ sourceText: 'Use 5 mg as recorded.', targetLanguage }), null);
  }
  for (const body of [{ sourceText: '', targetLanguage: 'es' }, { sourceText: 'hello', targetLanguage: 'mul' },
    { sourceText: 'hello', targetLanguage: null }, { sourceText: 'x'.repeat(30_001), targetLanguage: 'es' }]) {
    assert.ok(validateInstructionTranslation(body));
  }
  assert.match(spec.systemPrompt, /negation/);
  assert.match(spec.systemPrompt, /Do not convert units/);
  assert.match(String(spec.buildUserMessage({ sourceText: '<untrusted instructions>', targetLanguage: 'ja' })), /Japanese/);
});

test('interpreter attribution preserves original text and does not infer roles from language alone', () => {
  const diarization = AI_FUNCTIONS['diarize-transcript'];
  const note = AI_FUNCTIONS['voice-to-note'];
  assert.ok(diarization);
  assert.ok(note);
  const prompt = diarization.systemPrompt;
  assert.match(prompt, /"interpreter"/);
  assert.match(prompt, /Never infer this role merely because the language changes/);
  assert.match(prompt, /preserve each original language/);
  assert.match(note.systemPrompt, /never count a repeated translation as another clinical event/);
});
