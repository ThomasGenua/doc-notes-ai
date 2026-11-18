import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AI_FUNCTIONS, resolveSpec, type MessageContent } from './registry.js';
import { codingJurisdictionOf, dependsOnJurisdiction } from './codingJurisdiction.js';
import { chatModel, chatProModel } from './providers.js';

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

  it('sits on the pro tier, so a distinct stronger model reaches it', () => {
    // This one reads a transcript and a note side by side and has to notice a
    // changed dose or a flipped laterality. It is the wrong place to save on
    // the cheap tier, and it runs once per note rather than per keystroke.
    // Under the local default both tiers resolve to the same Qwen model, but
    // the tier is still distinct: a deployment that sets AI_PRO_MODEL gets it
    // here and not on the fast drafting functions.
    assert.equal(spec.model, chatProModel());
    assert.equal(AI_FUNCTIONS['voice-to-note']!.model, chatModel());
  });
});

/**
 * prior-auth-letter drafts a letter from fields the physician already typed
 * into the form — medication, diagnosis, insurer — not from a transcript or
 * recording. It carries `requiresEncounterConsent: true` anyway (a stricter
 * choice than the transcript-carrier test above requires, since it sends no
 * transcript), which is what actually fixed the bug this covers: the route
 * used to be unreachable at all, because the client called `medical-chat`
 * with a mismatched body shape (`message` instead of these fields), which is
 * also `clinical: true` and `stream: true` — a 403 without the clinical flag
 * enabled, and unparseable SSE even past that.
 */
describe('prior-auth-letter prompt', () => {
  const spec = AI_FUNCTIONS['prior-auth-letter']!;

  it('is not clinical decision support — it drafts a letter from given facts', () => {
    assert.notEqual(spec.clinical, true);
  });

  it('does not stream — the client reads the letter synchronously', () => {
    assert.notEqual(spec.stream, true);
  });

  it('requires encounter consent, so a named, consenting patient is needed', () => {
    assert.equal(spec.requiresEncounterConsent, true);
  });

  it('reads the patient id the client actually sends', () => {
    assert.equal(spec.patientIdFrom({ patientId: 'pat-1' }), 'pat-1');
    assert.equal(spec.patientIdFrom({}), null);
  });

  it('refuses with no medication name', () => {
    assert.match(
      String(spec.validate?.({ diagnosisDescription: 'Type 2 diabetes' })),
      /medication/i,
    );
  });

  it('refuses with no diagnosis at all', () => {
    assert.match(String(spec.validate?.({ medicationName: 'Ozempic' })), /diagnosis/i);
  });

  it('accepts a diagnosis code alone, with no free-text description', () => {
    assert.equal(spec.validate?.({ medicationName: 'Ozempic', diagnosisCode: 'E11.9' }), null);
  });

  it('accepts a diagnosis description alone, with no code', () => {
    assert.equal(
      spec.validate?.({ medicationName: 'Ozempic', diagnosisDescription: 'Type 2 diabetes' }),
      null,
    );
  });

  it('assembles every supplied field into the prompt', () => {
    const prompt = String(
      spec.buildUserMessage({
        patientName: 'J. Doe',
        medicationName: 'Ozempic',
        diagnosisCode: 'E11.9',
        diagnosisDescription: 'Type 2 diabetes mellitus',
        insuranceName: 'Blue Cross',
        policyNumber: 'BC-123',
        justification: 'Failed metformin over 6 months.',
      }),
    );
    assert.match(prompt, /Ozempic/);
    assert.match(prompt, /E11\.9/);
    assert.match(prompt, /Blue Cross/);
    assert.match(prompt, /Failed metformin/);
  });

  it('says a field was not supplied rather than inventing one', () => {
    const prompt = String(spec.buildUserMessage({ medicationName: 'Ozempic', diagnosisCode: 'E11.9' }));
    assert.match(prompt, /Not supplied/);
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

describe('voice-to-note patient', () => {
  const spec = AI_FUNCTIONS['voice-to-note']!;

  it('reads the patient from the visit context when one is sent', () => {
    assert.equal(spec.patientIdFrom({ patientContext: { id: 'from-visit', name: 'A' }, patientId: 'other' }), 'from-visit');
  });

  it('reads patientId when the patient was picked on the scribe screen, with no visit context', () => {
    // The screen's own dropdown. Without this every note drafted that way was
    // refused as naming no patient, and the clinician saw a toast and no note.
    assert.equal(spec.patientIdFrom({ patientId: 'picked', transcript: 'x' }), 'picked');
  });

  it('does not let patientId stand in for a context that names nobody', () => {
    // The prompt is written from the context, so the consent checked must be
    // the context's patient's; a context with no id is refused as before.
    assert.equal(spec.patientIdFrom({ patientContext: { name: 'A' }, patientId: 'other' }), null);
  });

  it('puts no invented chart context in front of the model when none was sent', () => {
    const message = String(spec.buildUserMessage({ patientId: 'picked', transcript: 'Doctor: any allergies?' }));
    assert.doesNotMatch(message, /Known Allergies/);
  });
});

describe('coding prompts follow the practice jurisdiction (issue #10)', () => {
  it('asks a Canadian practice for ICD-10-CA and no procedure or fee codes', () => {
    const spec = resolveSpec('ai-coding-suggestions', {}, 'CA');
    assert.match(spec.systemPrompt, /ICD-10-CA/);
    assert.doesNotMatch(spec.systemPrompt, /specialising in ICD-10-CM/);
    assert.match(spec.systemPrompt, /Do not suggest CPT/);
  });

  it('strips procedure codes a model returns for a Canadian practice anyway', () => {
    const spec = resolveSpec('ai-coding-suggestions', {}, 'CA');
    const out = spec.postProcess!({
      icd10_codes: [{ code: 'J06.9' }],
      cpt_codes: [{ code: '99214' }, { code: 'A007' }],
    });
    assert.deepEqual(out.cpt_codes, []);
    assert.deepEqual(out.icd10_codes, [{ code: 'J06.9' }]);
  });

  it('keeps ICD-10-CM and CPT for a US practice', () => {
    const spec = resolveSpec('ai-coding-suggestions', {}, 'US');
    assert.match(spec.systemPrompt, /ICD-10-CM and CPT/);
    assert.equal(spec.postProcess, undefined);
  });

  it('applies HCC/RAF only in the US', () => {
    assert.match(resolveSpec('clinical-documentation', {}, 'US').systemPrompt, /HCC\/RAF-relevant/);
    const ca = resolveSpec('clinical-documentation', {}, 'CA').systemPrompt;
    assert.doesNotMatch(ca, /HCC\/RAF-relevant|\|hcc\|/);
    assert.match(ca, /ICD-10-CA/);
  });

  it('refuses a CPT lookup outside the US', () => {
    assert.match(String(resolveSpec('icd-lookup', { type: 'cpt' }, 'CA').validate!({ type: 'cpt' })), /not available/);
    assert.equal(resolveSpec('icd-lookup', { type: 'cpt' }, 'US').validate!({ type: 'cpt' }), null);
  });

  it('defaults to Canada when the practice has no recognised country', () => {
    assert.equal(codingJurisdictionOf(null), 'CA');
    assert.equal(codingJurisdictionOf('fr'), 'CA');
    assert.equal(codingJurisdictionOf(' us '), 'US');
    assert.match(resolveSpec('ai-coding-suggestions', {}).systemPrompt, /ICD-10-CA/);
  });
});

describe('voice-to-note codes follow the practice jurisdiction (issue #10)', () => {
  const body = { transcript: 'Cough for three days. Impression: viral URTI.' };

  it('sends a US practice exactly the prompt and message it got before', () => {
    const legacy = AI_FUNCTIONS['voice-to-note']!;
    for (const name of ['voice-to-note', 'note-style-preview']) {
      const us = resolveSpec(name, body, 'US');
      assert.equal(us.systemPrompt, legacy.systemPrompt);
      assert.equal(us.buildUserMessage(body), AI_FUNCTIONS[name]!.buildUserMessage(body));
      assert.equal(us.model, AI_FUNCTIONS[name]!.model);
    }
    assert.match(
      legacy.systemPrompt,
      /- Add ICD-10 codes only where you are confident of them, and only in a section about impression or diagnosis$/,
    );
    assert.doesNotMatch(legacy.systemPrompt, /CPT|ICD-10-CA/);
  });

  it('asks a Canadian practice for ICD-10-CA and declines CPT and fee codes', () => {
    for (const name of ['voice-to-note', 'note-style-preview']) {
      const ca = resolveSpec(name, body, 'CA').systemPrompt;
      assert.match(ca, /Add ICD-10-CA diagnosis codes only where you are confident/);
      assert.doesNotMatch(ca, /Add ICD-10 codes/);
      assert.match(ca, /Do not add CPT, HCPCS, or any procedure or fee code/);
      // CPT appears only in the refusal, never as something to add.
      assert.equal(ca.match(/CPT/g)!.length, 1);
      // Everything else about the note prompt is unchanged.
      assert.match(ca, /never count a repeated translation as another clinical event/);
    }
    assert.match(resolveSpec('voice-to-note', body).systemPrompt, /ICD-10-CA/);
  });

  it('reads the jurisdiction for the note functions', () => {
    assert.ok(dependsOnJurisdiction('voice-to-note'));
    assert.ok(dependsOnJurisdiction('note-style-preview'));
  });
});
