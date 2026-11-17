import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PATIENT_REPORTED_HEADING, preChartTextProblem } from './prechart-text.js';

const block = `${PATIENT_REPORTED_HEADING}, submitted 2026-11-14:\n- Main concerns: Cough / worse at night\n- Medications reported: Ramipril`;
const draft = `SUBJECTIVE:\n${block}\nPresenting complaint: ***\n\nOBJECTIVE:\nExamination: ***`;
const answers = { concerns: 'Cough\nworse at night', medications: 'Ramipril' };

test('a starter with the labelled patient answers and blanks is accepted', () => {
  assert.equal(preChartTextProblem(draft, answers), null);
});

test('patient answers without the patient-reported heading are refused', () => {
  assert.match(preChartTextProblem(draft.replace(PATIENT_REPORTED_HEADING, 'History'), answers)!, /patient-reported/);
});

test('a pre-chart with no blanks left is refused, so it cannot be signed untouched', () => {
  assert.match(preChartTextProblem(draft.replaceAll('***', 'normal'), answers)!, /blanks/);
});

test('answers that are not in the labelled block are refused', () => {
  assert.match(preChartTextProblem(draft, { ...answers, allergies: 'Penicillin' })!, /does not match/);
  const outside = `SUBJECTIVE:\n${block.replace('\n- Medications reported: Ramipril', '')}\n\nOBJECTIVE:\nMedications reported: Ramipril ***`;
  assert.match(preChartTextProblem(outside, answers)!, /does not match/);
});
