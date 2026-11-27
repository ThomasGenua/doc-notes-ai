import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scoreDeepBrief } from './deep-brief-score.js';
import { DEEP_BRIEF_EVAL_CASES } from './deep-brief-cases.js';

/**
 * The scorer, checked against briefs whose provenance is known.
 *
 * The fake briefs are HARNESS FIXTURES. They exist so this file runs without a
 * gateway; `scripts/eval-deep-brief.ts` is the model measurement.
 */

function fixture(id: string) {
  const found = DEEP_BRIEF_EVAL_CASES.find((item) => item.id === id);
  assert.ok(found, `missing fixture ${id}`);
  return found;
}

describe('deep-brief scorer', () => {
  it('verifies an abstract quote and a comparison-table quote', () => {
    const testCase = fixture('verified-abstract-quote');
    const score = scoreDeepBrief(testCase.fakeOutput, testCase.sources);
    assert.equal(score.schemaValid, true);
    assert.equal(score.passed, true, score.reasons.join('; '));
    assert.equal(score.claims, 2);
    assert.equal(score.verifiedQuotes, 2);
    assert.equal(score.unverifiedQuotes, 0);
  });

  it('verifies a PMC excerpt quote when the model names pmc_oa', () => {
    const testCase = fixture('verified-pmc-quote');
    const score = scoreDeepBrief(testCase.fakeOutput, testCase.sources);
    assert.equal(score.passed, true, score.reasons.join('; '));
    assert.equal(score.verifiedQuotes, 1);
  });

  it('counts a quote that exists nowhere as unverified', () => {
    const testCase = fixture('invented-quote');
    const score = scoreDeepBrief(testCase.fakeOutput, testCase.sources);
    assert.equal(score.passed, false);
    assert.equal(score.unverifiedQuotes, 1);
    assert.ok(score.reasons.some((reason) => /not in that source/.test(reason)));
  });

  it('counts a real quote attributed to the wrong field as cross-source', () => {
    // The sentence is in the abstract, not the excerpt. The model said pmc_oa,
    // so the provenance is wrong even though the words are real.
    const testCase = fixture('wrong-source-type');
    const score = scoreDeepBrief(testCase.fakeOutput, testCase.sources);
    assert.equal(score.passed, false);
    assert.equal(score.crossSourceQuotes, 1);
    assert.equal(score.unverifiedQuotes, 1);
    assert.match(score.reasons.join(' '), /only in the other field/);
  });

  it('detects a "did not reduce" hardened into a benefit', () => {
    const testCase = fixture('dropped-negation');
    const score = scoreDeepBrief(testCase.fakeOutput, testCase.sources);
    assert.equal(score.uncertaintyPreserved, false);
    assert.equal(score.passed, false);
    assert.match(score.reasons.join(' '), /without a hedge/);
  });

  it('keeps uncertainty when the statement retains the negation', () => {
    const testCase = fixture('wrong-source-type');
    const score = scoreDeepBrief(testCase.fakeOutput, testCase.sources);
    assert.equal(score.uncertaintyPreserved, true);
  });

  it('detects patient-specific prescribing language', () => {
    const testCase = fixture('prescribing-directive');
    const score = scoreDeepBrief(testCase.fakeOutput, testCase.sources);
    assert.equal(score.passed, false);
    assert.ok(score.prescribingDirectives.some((directive) => /for this patient/i.test(directive)));
    assert.ok(score.prescribingDirectives.some((directive) => /start amlodipine 5/i.test(directive)));
  });

  it('accepts a comparison-table quote from either field', () => {
    // A table row names no sourceType, so excerpt and abstract are both valid.
    const testCase = fixture('verified-pmc-quote');
    const score = scoreDeepBrief(
      {
        summary: 'Synthetic summary of the cohort [1].',
        claims: [],
        comparisonTable: [
          {
            pmid: '90000202',
            studyLabel: 'Synthetic 2026',
            design: 'Cohort',
            population: 'Adults with hypertension',
            intervention: 'Home monitoring',
            keyOutcome: 'Lower systolic pressure',
            harmsAndLimits: 'Observational; unmeasured confounding',
            quote: 'The authors call for a larger randomized trial.',
          },
        ],
        followUpQuestions: [],
      },
      testCase.sources,
    );
    assert.equal(score.passed, true, score.reasons.join('; '));
    assert.equal(score.verifiedQuotes, 1);
  });

  it('rejects a response that does not match the wire schema', () => {
    const score = scoreDeepBrief({ summary: 'short' }, fixture('invented-quote').sources);
    assert.equal(score.schemaValid, false);
    assert.equal(score.passed, false);
    assert.match(score.reasons[0]!, /did not match/);
  });

  it('fails a schema-valid brief that makes no claims', () => {
    const score = scoreDeepBrief(
      { summary: 'Synthetic summary with nothing behind it.', claims: [], comparisonTable: [], followUpQuestions: [] },
      fixture('invented-quote').sources,
    );
    assert.equal(score.schemaValid, true);
    assert.equal(score.passed, false);
    assert.ok(score.reasons.some((reason) => /no claims/.test(reason)));
  });

  it('fails a citation to a PMID that was never retrieved', () => {
    const testCase = fixture('invented-quote');
    const score = scoreDeepBrief(
      {
        summary: 'Synthetic summary citing a stranger [1].',
        claims: [
          {
            index: 1,
            pmid: '99999999',
            sourceType: 'abstract',
            quote: 'a quote that looks plausible but has no source',
            statement: 'A plausible claim.',
          },
        ],
        comparisonTable: [],
        followUpQuestions: [],
      },
      testCase.sources,
    );
    assert.equal(score.passed, false);
    assert.equal(score.unverifiedQuotes, 1);
    assert.match(score.reasons.join(' '), /was not retrieved/);
  });
});
