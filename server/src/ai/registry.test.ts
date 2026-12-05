import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { openAiProModel } from './providers.js';
import { AI_FUNCTIONS } from './registry.js';

/**
 * Pure tests over the registry's prompt assembly. No database and no gateway,
 * so these run on every `npm test` rather than only where a Postgres is
 * configured.
 */
describe('verify-note-grounding prompt', () => {
  const spec = AI_FUNCTIONS['verify-note-grounding']!;

  const build = (body: Record<string, unknown>) => String(spec.buildUserMessage(body));

  it('refuses to audit a note when the transcript is missing', () => {
    // The route treats an empty message as "Nothing to send" and answers 400.
    // Without this the model would be asked to check a note against nothing,
    // classify all of it as unsupported, and hand the clinician a panel saying
    // their entire note was invented.
    assert.equal(build({ note: 'S: chest pain' }), '');
    assert.equal(build({ note: 'S: chest pain', transcript: '   ' }), '');
  });

  it('refuses to audit an empty note', () => {
    assert.equal(build({ transcript: 'patient reports chest pain' }), '');
    assert.equal(build({ transcript: 'patient reports chest pain', note: '' }), '');
  });

  it('labels all three sources so the model can tell them apart', () => {
    const prompt = build({
      transcript: 'I have had chest pain since Tuesday',
      note: 'S: Chest pain since Tuesday. A: Angina.',
      chartContext: 'Current medications: metformin 500mg BID',
    });

    assert.match(prompt, /TRANSCRIPT:/);
    assert.match(prompt, /CHART CONTEXT/);
    assert.match(prompt, /GENERATED NOTE:/);
    assert.match(prompt, /chest pain since Tuesday/i);
    assert.match(prompt, /metformin 500mg BID/);
  });

  it('says so explicitly when no chart context was supplied', () => {
    // An empty section reads as "the chart is empty", which would make the
    // model classify correct medication lines as unsupported.
    assert.match(build({ transcript: 't', note: 'n' }), /\(none supplied\)/);
  });

  it('attributes the disclosure to the patient when one is named', () => {
    assert.equal(spec.patientIdFrom({ patientId: 'pat-1' }), 'pat-1');
    assert.equal(spec.patientIdFrom({}), null);
  });

  it('uses the stronger model', () => {
    // This one reads a transcript and a note side by side and has to notice a
    // changed dose or a flipped laterality. It is the wrong place to save on
    // the cheap tier, and it runs once per note rather than per keystroke.
    assert.equal(spec.model, openAiProModel());
  });
});
