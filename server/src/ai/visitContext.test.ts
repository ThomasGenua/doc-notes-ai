import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AI_FUNCTIONS, isAiFunction, resolveSpec } from './registry.js';
import { parseDeepgramResponse, providerDiarization } from './transcribe-capabilities.js';
import {
  captureModeToPrompt,
  readCaptureMode,
  validateVisitContextBody,
  visitContextToPrompt,
} from './visitContext.js';
import {
  postProcessVisitCopilot,
  validateVisitCopilot,
  visitCopilotSystemPrompt,
  visitCopilotUserMessage,
} from './visitCopilot.js';

describe('visit context and clinician dictation mode', () => {
  it('defaults to ambient and accepts direct clinician dictation mode', () => {
    assert.deepEqual(readCaptureMode({}), { mode: 'ambient', error: null });
    assert.deepEqual(readCaptureMode({ captureMode: 'dictate' }), { mode: 'dictate', error: null });
    assert.ok(readCaptureMode({ captureMode: 'unknown' }).error);
    assert.equal(captureModeToPrompt({ captureMode: 'ambient' }), '');
    assert.match(captureModeToPrompt({ captureMode: 'dictate' }), /direct clinician dictation/i);
  });

  it('validates visit context bounds and labels context as background only', () => {
    assert.equal(
      validateVisitContextBody({
        captureMode: 'dictate',
        visitContext: {
          scratchpad: 'Triage BP 142/88. Patient brought home log.',
          sources: [{ label: 'Recent labs', kind: 'lab', excerpt: 'HbA1c 7.4% (2026-10-12)' }],
        },
      }),
      null,
    );
    assert.ok(validateVisitContextBody({ visitContext: { scratchpad: 'x'.repeat(12_001) } }));
    const prompt = visitContextToPrompt({
      visitContext: {
        scratchpad: 'Home BP 135/82',
        sources: [{ label: 'Cardiology consult', kind: 'document', excerpt: 'EF 55%' }],
      },
    });
    assert.match(prompt, /background only/i);
    assert.match(prompt, /Home BP 135\/82/);
    assert.match(prompt, /\[DOCUMENT\] Cardiology consult/);
  });

  it('injects visit context and dictation mode into voice-to-note prompt', () => {
    const msg = AI_FUNCTIONS['voice-to-note']!.buildUserMessage({
      transcript: 'Lungs clear bilaterally, start ramipril 5 mg daily.',
      captureMode: 'dictate',
      visitContext: { scratchpad: 'Prior creatinine 84 umol/L', sources: [] },
    });
    assert.equal(typeof msg, 'string');
    assert.match(String(msg), /Prior creatinine 84 umol\/L/);
    assert.match(String(msg), /direct clinician dictation/i);
  });
});

describe('Deepgram acoustic speaker diarization parsing', () => {
  it('recognises nova-2 and nova-3 as diarization-capable models', () => {
    assert.equal(providerDiarization('nova-2'), true);
    assert.equal(providerDiarization('nova-3'), true);
    assert.equal(providerDiarization('whisper-1'), false);
  });

  it('maps acoustic speaker indices to opaque labels without guessing roles', () => {
    const parsed = parseDeepgramResponse(
      {
        results: {
          channels: [{ alternatives: [{ transcript: 'Hello there. My knee hurts.' }] }],
          utterances: [
            { start: 0.2, end: 1.4, transcript: 'Hello there.', speaker: 0 },
            { start: 1.5, end: 3.1, transcript: 'My knee hurts.', speaker: 1 },
          ],
        },
      },
      10,
    );
    assert.equal(parsed.diarized, true);
    assert.equal(parsed.text, 'Hello there. My knee hurts.');
    assert.deepEqual(parsed.segments, [
      { start: 0.2, end: 1.4, text: 'Hello there.', speakerId: 'Speaker 1' },
      { start: 1.5, end: 3.1, text: 'My knee hurts.', speakerId: 'Speaker 2' },
    ]);
  });

  it('falls back honestly to plain text when utterance timestamps are malformed', () => {
    const parsed = parseDeepgramResponse(
      {
        results: {
          channels: [{ alternatives: [{ transcript: 'Fallback text.' }] }],
          utterances: [{ start: 5, end: 2, transcript: 'Backwards', speaker: 0 }],
        },
      },
      10,
    );
    assert.equal(parsed.diarized, false);
    assert.equal(parsed.segments, null);
    assert.equal(parsed.text, 'Fallback text.');
  });
});

describe('visit copilot (ask visit & ICD-10-CA review)', () => {
  it('registers visit-copilot dynamically with encounter consent and Canadian coding rules', () => {
    assert.equal(isAiFunction('visit-copilot'), true);
    const spec = resolveSpec(
      'visit-copilot',
      { mode: 'icd10-suggestions', note: 'Assessment: Essential hypertension.', patientId: 'pat-1' },
      'CA',
    );
    assert.equal(spec.requiresEncounterConsent, true);
    assert.equal(spec.json, true);
    assert.match(spec.systemPrompt, /ICD-10-CA/);
    assert.match(spec.systemPrompt, /Never suggest OHIP/);
  });

  it('validates input and builds user message cleanly', () => {
    assert.ok(validateVisitCopilot({ mode: 'ask', note: 'SOAP', question: '' }));
    assert.equal(validateVisitCopilot({ mode: 'ask', note: 'SOAP', question: 'What dose?' }), null);
    assert.equal(validateVisitCopilot({ mode: 'icd10-suggestions', note: 'Assessment: Asthma' }), null);
    assert.match(visitCopilotSystemPrompt('ask', 'CA'), /VERBATIM quote/);
    assert.match(
      visitCopilotUserMessage({ mode: 'ask', note: 'Plan: Stop ramipril.', transcript: 'Patient: stopped last week', question: 'When stopped?', signed: true }),
      /CLINICAL NOTE \(signed\):/,
    );
  });

  it('strips non-ICD-10 procedure/fee codes and flags unverified quotes', () => {
    const note = 'Assessment: Essential hypertension, well controlled. Plan: Continue amlodipine 5 mg.';
    const processed = postProcessVisitCopilot(
      {
        codes: [
          { code: 'I10', description: 'Essential (primary) hypertension', quote: 'Essential hypertension', rationale: 'Explicitly stated' },
          { code: 'A007A', description: 'OHIP intermediate assessment', quote: 'Essential hypertension', rationale: 'Hallucinated fee code' },
          { code: '99213', description: 'US CPT code', quote: 'Essential hypertension', rationale: 'Hallucinated CPT' },
        ],
      },
      'icd10-suggestions',
      note,
      '',
    ) as { codes: Array<{ code: string; quoteVerified: boolean }>; reviewOnly: boolean };
    assert.equal(processed.reviewOnly, true);
    assert.equal(processed.codes.length, 1);
    assert.equal(processed.codes[0]?.code, 'I10');
    assert.equal(processed.codes[0]?.quoteVerified, true);

    const askProcessed = postProcessVisitCopilot(
      {
        answer: 'Amlodipine 5 mg is continued.',
        citations: [
          { source: 'note', quote: 'Continue amlodipine 5 mg' },
          { source: 'note', quote: 'Fabricated quote not present' },
        ],
        missingFromVisit: false,
      },
      'ask',
      note,
      '',
    ) as { citations: Array<{ verified: boolean }> };
    assert.equal(askProcessed.citations[0]?.verified, true);
    assert.equal(askProcessed.citations[1]?.verified, false);
  });
});
