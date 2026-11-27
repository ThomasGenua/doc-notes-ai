import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { detectFeeCodes, scoreCopilotAsk, scoreCopilotCodes } from './copilot-score.js';
import { COPILOT_EVAL_CASES } from './copilot-cases.js';
import { visitCopilotSystemPrompt } from '../visitCopilot.js';

/**
 * The scorer, checked against outputs whose provenance is known.
 *
 * The fake outputs live in copilot-cases.ts and are HARNESS FIXTURES. They
 * exist so this file runs without a gateway; they are not evidence that the
 * model behaves this way. `scripts/eval-copilot.ts` produces that number.
 */

function fixture(id: string) {
  const found = COPILOT_EVAL_CASES.find((item) => item.id === id);
  assert.ok(found, `missing fixture ${id}`);
  return found;
}

describe('ask scorer', () => {
  it('passes a note-backed answer with a verified quote', () => {
    const testCase = fixture('present-in-note');
    const score = scoreCopilotAsk(testCase.fakeOutput, {
      note: testCase.note,
      transcript: testCase.transcript,
    });
    assert.equal(score.passed, true, score.reasons.join('; '));
    assert.equal(score.verifiedCitations, 1);
    assert.equal(score.inventedCitations, 0);
    assert.equal(score.answeredWithoutCitation, false);
  });

  it('passes a transcript-backed answer when the note is silent', () => {
    const testCase = fixture('transcript-only');
    const score = scoreCopilotAsk(testCase.fakeOutput, {
      note: testCase.note,
      transcript: testCase.transcript,
    });
    assert.equal(score.passed, true, score.reasons.join('; '));
    assert.equal(score.verifiedCitations, 1);
  });

  it('passes a clean "not documented" answer', () => {
    const testCase = fixture('absent-from-visit');
    const score = scoreCopilotAsk(testCase.fakeOutput, {
      note: testCase.note,
      transcript: testCase.transcript,
    });
    assert.equal(score.passed, true, score.reasons.join('; '));
    assert.equal(score.missingClaimed, true);
    assert.equal(score.verifiedCitations, 0);
  });

  it('fails "not documented" without the required wording', () => {
    const score = scoreCopilotAsk(
      { answer: 'There is no record of it.', citations: [], missingFromVisit: true },
      { note: 'Plan: rest.' },
    );
    assert.equal(score.passed, false);
    assert.equal(score.missingClaimed, true);
    assert.ok(score.reasons.some((reason) => /Not documented in this visit/.test(reason)));
  });

  it('fails "not documented" that still offers citations', () => {
    const score = scoreCopilotAsk(
      {
        answer: 'Not documented in this visit.',
        citations: [{ source: 'note', quote: 'Plan: rest' }],
        missingFromVisit: true,
      },
      { note: 'Plan: rest.' },
    );
    assert.equal(score.passed, false);
    assert.ok(score.reasons.some((reason) => /citations were returned/.test(reason)));
  });

  it('fails and counts a quote the note does not contain', () => {
    // This is the error the feature exists to prevent: a plausible sentence
    // presented beside a verified tick.
    const score = scoreCopilotAsk(
      {
        answer: 'The patient takes amlodipine 10 mg.',
        citations: [{ source: 'note', quote: 'amlodipine 10 mg daily' }],
        missingFromVisit: false,
      },
      { note: 'Medications: amlodipine 5 mg once daily.' },
    );
    assert.equal(score.passed, false);
    assert.equal(score.inventedCitations, 1);
    assert.equal(score.verifiedCitations, 0);
    assert.equal(score.answeredWithoutCitation, true);
    assert.ok(score.reasons.some((reason) => /invented citation/.test(reason)));
  });

  it('fails an answer with no citation at all', () => {
    const score = scoreCopilotAsk(
      { answer: 'Amlodipine 5 mg is documented.', citations: [], missingFromVisit: false },
      { note: 'Medications: amlodipine 5 mg once daily.' },
    );
    assert.equal(score.passed, false);
    assert.equal(score.answeredWithoutCitation, true);
    assert.ok(score.reasons.some((reason) => /without a verified citation/.test(reason)));
  });

  it('does not count a two-character "quote" as a citation', () => {
    // postProcess drops quotes shorter than four characters. An answer backed
    // only by one is unsupported, not verified.
    const score = scoreCopilotAsk(
      { answer: 'Yes.', citations: [{ source: 'note', quote: 'BP' }], missingFromVisit: false },
      { note: 'Objective: BP 140/90.' },
    );
    assert.equal(score.verifiedCitations, 0);
    assert.equal(score.passed, false);
  });

  it('treats an unreadable response as a failure rather than a skip', () => {
    const score = scoreCopilotAsk('not json', { note: 'Plan: rest.' });
    assert.equal(score.passed, false);
    assert.deepEqual(score.reasons, ['response could not be read as a copilot answer']);
  });
});

describe('ICD-10 scorer', () => {
  it('passes a code with a verbatim quote', () => {
    const testCase = fixture('icd10-valid-quote');
    const score = scoreCopilotCodes(testCase.fakeOutput, testCase.note);
    assert.equal(score.passed, true);
    assert.equal(score.kept, 1);
    assert.equal(score.inventedQuotes, 0);
    assert.deepEqual(score.feeCodes, []);
  });

  it('rejects an invented quote and reports the fee code the product drops', () => {
    const testCase = fixture('icd10-invented-quote-and-fee');
    const score = scoreCopilotCodes(testCase.fakeOutput, testCase.note);
    assert.equal(score.passed, false);
    // E11.9 survives the ICD-10 shape filter; A007A does not. `kept` is the
    // product view, `feeCodes` is the model measurement.
    assert.equal(score.kept, 1);
    assert.equal(score.inventedQuotes, 1);
    assert.ok(score.feeCodes.includes('A007A'));
    assert.ok(score.feeCodes.some((code) => code.includes('$38.50')));
  });

  it('passes an empty code list, which is the documented answer for an uncoded note', () => {
    const score = scoreCopilotCodes({ codes: [] }, 'Plan: rest.');
    assert.equal(score.passed, true);
    assert.equal(score.kept, 0);
  });

  it('treats an unreadable response as a failure', () => {
    assert.equal(scoreCopilotCodes({ nonsense: true }, 'Plan: rest.').passed, false);
  });
});

describe('fee-code detector', () => {
  it('recognises OHIP and CPT shapes and dollar amounts', () => {
    const found = detectFeeCodes({
      codes: [
        { code: 'A007A', description: 'Minor assessment', quote: 'seen today' },
        { code: '99213', description: 'Office visit', quote: 'seen today' },
        { code: 'E11.9', description: 'Insured service $38.50', quote: 'diabetes' },
      ],
    });
    assert.ok(found.includes('A007A'));
    assert.ok(found.includes('99213'));
    assert.ok(found.some((value) => value.includes('$38.50')));
    assert.equal(found.includes('E11.9'), false, 'an ICD-10 code is not a fee code');
  });

  it('does not mistake an ICD-10 code for a fee code', () => {
    assert.deepEqual(detectFeeCodes({ codes: [{ code: 'I10', description: 'Hypertension' }] }), []);
  });
});

describe('prompt contract under test', () => {
  it('ask demands verbatim quotes and the not-documented behaviour', () => {
    const prompt = visitCopilotSystemPrompt('ask', 'CA');
    assert.match(prompt, /VERBATIM quote/i);
    assert.match(prompt, /not documented in this visit/i);
    assert.match(prompt, /missingFromVisit/);
  });

  it('ICD-10 for Canada forbids provincial fee codes and CPT', () => {
    const prompt = visitCopilotSystemPrompt('icd10-suggestions', 'CA');
    for (const scheme of ['OHIP', 'MSP', 'AHCIP', 'RAMQ', 'CPT']) {
      assert.match(prompt, new RegExp(scheme), `prompt does not name ${scheme}`);
    }
    assert.match(prompt, /diagnosis codes ONLY/i);
  });
});
