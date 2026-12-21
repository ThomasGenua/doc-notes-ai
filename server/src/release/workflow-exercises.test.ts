import { it } from 'node:test';
import assert from 'node:assert/strict';
import { EVAL_CASES } from '../ai/evals/cases.js';
import { ENCOUNTERS, summarizeWorkflows, workflowWorksheet } from './workflow-exercises.js';

const revision = 'a'.repeat(40);
it('prepares ten distinct real fixtures across five review checklists with all observations missing', () => {
  const sheet = workflowWorksheet(revision);
  assert.equal(new Set(ENCOUNTERS.map(([specialty]) => specialty)).size, 5);
  assert.equal(new Set(sheet.encounters.map((e) => e.fixture)).size, 10);
  assert.ok(sheet.encounters.every((e) => EVAL_CASES.some((c) => c.id === e.fixture)));
  const report = summarizeWorkflows(sheet, revision);
  assert.equal(report.counts.NOT_RUN, 10);
  assert.equal(report.unresolved.length, 10);
  assert.equal(report.reviewSeconds, null);
  assert.equal(report.corrections, null);
  assert.equal(report.clinicalReleaseReady, false);
});

it('keeps incomplete, blocked and unsafe encounters visible even when filing succeeded', () => {
  const sheet = workflowWorksheet(revision);
  for (const row of sheet.encounters) {
    Object.assign(row, {
      outcome: 'CONFIRMED_TEST_CHART',
      reviewSeconds: 10,
      corrections: 0,
      safetyConcern: false,
    });
  }
  assert.equal(summarizeWorkflows(sheet, revision).clinicalReleaseReady, false);
  sheet.encounters[0]!.outcome = 'WRONG_CHART';
  sheet.encounters[1]!.safetyConcern = true;
  sheet.encounters[2]!.reviewSeconds = null;
  sheet.encounters[3]!.outcome = 'BLOCKED';
  const report = summarizeWorkflows(sheet, revision);
  assert.equal(report.stopExercise, true);
  assert.equal(report.measured, 9);
  assert.equal(report.reviewSeconds, 90);
  assert.equal(report.corrections, 0);
  assert.equal(report.unresolved.length, 4);
});

it('rejects a different candidate, repeated cases, unexpected text and invented measurements', () => {
  const sheet = workflowWorksheet(revision);
  assert.throws(() => summarizeWorkflows(sheet, 'b'.repeat(40)));
  assert.throws(() => summarizeWorkflows({ ...sheet, fixtureHash: 'b'.repeat(64) }, revision));
  assert.throws(() => summarizeWorkflows({ ...sheet, patient: 'extra' }, revision));
  sheet.encounters[1]!.reviewSeconds = 10;
  assert.throws(() => summarizeWorkflows(sheet, revision));
  sheet.encounters[1] = sheet.encounters[0]!;
  assert.throws(() => summarizeWorkflows(sheet, revision));
});
