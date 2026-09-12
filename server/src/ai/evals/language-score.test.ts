import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGE_CASES } from './language-cases.js';
import { LANGUAGE_FIXTURE_HASH, languageQualityReport, outputHash, type LanguageEvidence } from './language-score.js';

test('all seven languages remain unvalidated without actual outputs and review', () => {
  const report = languageQualityReport();
  assert.equal(report.languages.length, 7); assert.equal(report.releaseReady, false);
  assert.ok(report.cases.every(item => item.status === 'not_evaluated'));
});
test('passing deterministic checks alone cannot approve a language', () => {
  const fixture = LANGUAGE_CASES[0]!;
  const evidence: LanguageEvidence = { model: 'synthetic-test-only', revision: 'test-revision', fixtureHash: LANGUAGE_FIXTURE_HASH,
    outputs: { [fixture.id]: 'Patient denies chest pain; 5 mg; review in 2 weeks.' }, reviews: [] };
  assert.equal(languageQualityReport(evidence).cases[0]?.status, 'needs_qualified_review');
  evidence.reviews = [{ caseId: fixture.id, reviewer: 'Fictional test reviewer', reviewedAt: '2026-09-12', outputHash: outputHash(evidence.outputs[fixture.id]!), approved: true, fixtureReviewed: true }];
  assert.equal(languageQualityReport(evidence).cases[0]?.status, 'reviewed_pass');
  assert.equal(languageQualityReport(evidence).releaseReady, false); // every other language is still missing
  evidence.outputs[fixture.id] += ' 50 mg';
  assert.equal(languageQualityReport(evidence).cases[0]?.status, 'failed_screening');
});
test('a fixture revision or modified output invalidates earlier approval', () => {
  const report = languageQualityReport({ model: 'test', revision: 'r', fixtureHash: 'old', outputs: {}, reviews: [] });
  assert.ok(report.cases.every(item => item.status === 'not_evaluated'));
  assert.notEqual(outputHash('5 mg'), outputHash('50 mg'));
});
