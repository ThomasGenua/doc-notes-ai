import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AI_FUNCTIONS, type MessageContent } from './registry.js';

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
    assert.match(spec.model, /pro/);
  });
});

/**
 * Consent, checked against what a function actually sends rather than against
 * a list somebody has to remember to update.
 *
 * verify-note-grounding shipped without `requiresEncounterConsent` while
 * sending the whole transcript and the whole note — more encounter content
 * than any of the six functions that did carry the flag. Nothing caught it,
 * because the only thing asserting the flag was one test naming one other
 * function. So this derives the answer instead: build each function's message
 * with a marker transcript, and any function whose message contains that
 * marker must require consent.
 *
 * A new function that reads a transcript is therefore gated by default — it
 * fails this test until somebody decides otherwise deliberately.
 */
describe('encounter consent covers every function that sends a transcript', () => {
  const MARKER = 'ZZ_TRANSCRIPT_MARKER_9137';

  /**
   * Enough fields for each spec to build a message; only transcript is marked.
   * The patient id appears in both shapes the registry reads — `patientId` and
   * `patientContext.id` — so the last test below measures whether a function
   * looks one up at all, not which key it happens to use.
   */
  const probeBody = {
    transcript: MARKER,
    note: 'S: chest pain',
    patientId: 'pat-1',
    patientContext: { id: 'pat-1' },
    instruction: 'shorten it',
    kind: 'finding',
  };

  const flatten = (content: MessageContent): string =>
    typeof content === 'string'
      ? content
      : content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');

  const carriers = Object.entries(AI_FUNCTIONS).filter(([, spec]) => {
    try {
      return flatten(spec.buildUserMessage(probeBody)).includes(MARKER);
    } catch {
      // A spec that cannot build from this body sends no transcript from it.
      // The test below keeps that from quietly emptying the set.
      return false;
    }
  });

  it('finds the transcript-carrying functions, so the check is not vacuous', () => {
    // Without this, a change to buildUserMessage that stopped echoing the
    // transcript would empty `carriers` and the assertion below would pass
    // while checking nothing at all.
    const names = carriers.map(([name]) => name).sort();
    assert.deepEqual(names, [
      'diarize-transcript',
      'extract-critical-facts',
      'refine-note',
      'regenerate-soap-from-transcript',
      'verify-note-grounding',
      'voice-to-note',
    ]);
  });

  it('requires encounter consent from every one of them', () => {
    const ungated = carriers
      .filter(([, spec]) => spec.requiresEncounterConsent !== true)
      .map(([name]) => name);

    assert.deepEqual(
      ungated,
      [],
      `these functions send the transcript to the gateway without requiring consent: ${ungated.join(', ')}`,
    );
  });

  it('names a patient on every gated function, or the stored-grant check cannot run', () => {
    // patientConsentRefusal returns null for a null patientId, so a gated
    // function whose body carries no patient id is checked against the request
    // flag alone — which the caller sets. The flag is an assertion; the lookup
    // against patient_ai_consent_events is the control.
    for (const [name, spec] of carriers) {
      assert.equal(
        spec.patientIdFrom(probeBody),
        'pat-1',
        `${name} does not read a patient id, so its consent grant is never looked up`,
      );
    }
  });
});

describe('prior-auth-letter prompt', () => {
  const spec = AI_FUNCTIONS['prior-auth-letter']!;

  it('is documentation, not decision support', () => {
    // The bug this function exists to fix: it used to reuse medical-chat,
    // which is clinical:true and streams. A prior-auth letter restates a
    // decision the clinician already made in the fields on the form — the
    // same category as after-visit-summary, not decision support.
    assert.equal(spec.clinical, undefined);
    assert.equal(spec.stream, undefined);
  });

  it('never reads a transcript, so it needs no consent gate', () => {
    assert.equal(spec.requiresEncounterConsent, undefined);
  });

  it('refuses to draft with no medication named', () => {
    assert.match(
      spec.validate!({ diagnosisDescription: 'Type 2 diabetes' }) ?? '',
      /medication/i,
    );
  });

  it('refuses to draft with no diagnosis at all', () => {
    assert.match(spec.validate!({ medicationName: 'Ozempic' }) ?? '', /diagnosis/i);
  });

  it('accepts a diagnosis code alone, without a description', () => {
    assert.equal(spec.validate!({ medicationName: 'Ozempic', diagnosisCode: 'E11.9' }), null);
  });

  it('assembles the fields a clinician actually filled in', () => {
    const prompt = String(
      spec.buildUserMessage({
        patientName: 'J. Doe',
        medicationName: 'Ozempic',
        diagnosisCode: 'E11.9',
        diagnosisDescription: 'Type 2 diabetes mellitus',
        insuranceName: 'Blue Cross',
        policyNumber: 'ABC123',
        justification: 'Failed metformin and lifestyle modification over 6 months.',
      }),
    );
    assert.match(prompt, /J\. Doe/);
    assert.match(prompt, /Ozempic/);
    assert.match(prompt, /E11\.9/);
    assert.match(prompt, /Type 2 diabetes mellitus/);
    assert.match(prompt, /Blue Cross/);
    assert.match(prompt, /ABC123/);
    assert.match(prompt, /Failed metformin/);
  });

  it('says so rather than inventing a justification when none was given yet', () => {
    // The prompt itself must not quietly hand the model nothing and let it
    // fill the gap — that is exactly how a fabricated medical-necessity
    // claim would enter a real submission.
    const prompt = String(
      spec.buildUserMessage({ medicationName: 'Ozempic', diagnosisCode: 'E11.9' }),
    );
    assert.match(prompt, /note that justification should be added/i);
  });

  it('attributes the disclosure to a patient only when the form names one', () => {
    // patientName is free text on this form, not a chart reference — there
    // is no patient_id column on prior_authorizations — so this is
    // best-effort attribution, the same as after-visit-summary's own.
    assert.equal(spec.patientIdFrom({ patientId: 'pat-1' }), 'pat-1');
    assert.equal(spec.patientIdFrom({}), null);
  });
});
