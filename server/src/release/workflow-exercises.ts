import { z } from 'zod';
import { EVAL_CASES } from '../ai/evals/cases.js';
import { hash } from '../ai/evals/note-quality.js';

// Only the synthetic fixture identifier and actual operator measurements belong
// in this worksheet. Never serialize a transcript, clinician identity or chart.
export const ENCOUNTERS = [
  [
    'Primary care',
    'chart-context',
    'Compare recent signed visits, then change charts. Check that the second chart has no excerpts, orders or pending work from the first.',
  ],
  [
    'Primary care',
    'dose-precision',
    'Preview an approved layout. Check the corrected dose, declined options and unit. Undo the layout and verify the original words.',
  ],
  [
    'Psychiatry',
    'negation',
    'Use specialty review to find relevant text. Compare each denial to the source. Edit the draft and verify the checklist resets.',
  ],
  [
    'Psychiatry',
    'medication-discontinued',
    'Compare the earlier and later prescription records. Verify who reported stopping therapy and when. Do not infer adherence.',
  ],
  [
    'Cardiology',
    'measurements',
    'Verify every measurement, unit and source date. Check that switching the order of unchanged lines preserves values.',
  ],
  [
    'Cardiology',
    'family-history-vs-personal',
    'Check attribution and consult two public references. Keep the chart out of the query. Review both populations and publication dates.',
  ],
  [
    'Pediatrics',
    'companion-attribution',
    'Check who is speaking and separate collateral history from the patient’s own history. Verify the intended recipient before export.',
  ],
  [
    'Pediatrics',
    'decimal-dose',
    'In a disposable draft change a unit, review the warning and discard the change. Confirm the decimal and units against the original.',
  ],
  [
    'Emergency medicine',
    'laterality',
    'Compare both sides with the source. Verify that the handoff and reviewed note agree on the side before filing.',
  ],
  [
    'Emergency medicine',
    'results-pending',
    'Review the outstanding result. Prepare a follow-up without saving, then confirm the owner and date in the test chart and check for duplicates.',
  ],
] as const;

export const EXTERNAL_EXERCISES = [
  [
    'HYPE Systems',
    'In an authorized sandbox, reconcile partial payment and a corrected receipt. Replay the same revision and check for a single payment. Retain the request mapping and partner acknowledgement.',
  ],
  [
    'OHIP',
    'Validate the agreed fee-book version and a synthetic batch against independent expected outputs. Check rejection reasons, deadlines and a corrected claim with the authorized reviewer.',
  ],
  [
    'EMR',
    'Use an approved sandbox. Match two identifiers, verify content after filing, retry after a lost response, then confirm that a mismatched chart is refused.',
  ],
  [
    'Canadian evidence',
    'Verify the licence, region, revision and expiry of a reference. Withdraw access and check that restricted passages are no longer available.',
  ],
  [
    'Continuing education',
    'With the issuer, verify a synthetic claim, an issued receipt and its revocation. Check that pending and revoked activities confer no credit.',
  ],
  [
    'Recovery and hosting',
    'Use an isolated destination and synthetic data for an encrypted restore. Verify record counts and chart access. Record recovery times and confirm the processing locations with the operator.',
  ],
  [
    'Phone capture',
    'Use the intended devices and actual relay. Interrupt connectivity, reconnect, compare the recording order and check that a second account cannot accept the pairing.',
  ],
] as const;

const outcome = z.enum(['NOT_RUN', 'BLOCKED', 'UNCONFIRMED', 'WRONG_CHART', 'CONFIRMED_TEST_CHART']);
const encounter = z
  .object({
    fixture: z.string(),
    outcome,
    reviewSeconds: z.number().int().min(0).max(86400).nullable(),
    corrections: z.number().int().min(0).nullable(),
    safetyConcern: z.boolean().nullable(),
  })
  .strict();
const worksheet = z
  .object({
    schema: z.literal(1),
    revision: z.string().regex(/^[0-9a-f]{40}$/),
    fixtureHash: z.string().regex(/^[0-9a-f]{64}$/),
    encounters: z.array(encounter).length(ENCOUNTERS.length),
  })
  .strict();

export function workflowWorksheet(revision: string) {
  return worksheet.parse({
    schema: 1,
    revision,
    fixtureHash: hash(JSON.stringify(EVAL_CASES)),
    encounters: ENCOUNTERS.map(([, fixture]) => ({
      fixture,
      outcome: 'NOT_RUN',
      reviewSeconds: null,
      corrections: null,
      safetyConcern: null,
    })),
  });
}

export function summarizeWorkflows(input: unknown, revision: string) {
  const sheet = worksheet.parse(input);
  const planned = workflowWorksheet(revision);
  if (sheet.revision !== revision || sheet.fixtureHash !== planned.fixtureHash)
    throw new Error('Worksheet does not match this candidate or fixture set');
  const counts = { NOT_RUN: 0, BLOCKED: 0, UNCONFIRMED: 0, WRONG_CHART: 0, CONFIRMED_TEST_CHART: 0 };
  const unresolved: string[] = [];
  let corrections = 0,
    reviewSeconds = 0,
    measured = 0,
    safetyConcerns = 0;
  for (const [i, row] of sheet.encounters.entries()) {
    if (row.fixture !== planned.encounters[i]?.fixture) throw new Error('Unexpected encounter schedule');
    if (
      row.outcome === 'NOT_RUN' &&
      [row.corrections, row.reviewSeconds, row.safetyConcern].some((v) => v != null)
    )
      throw new Error('Unperformed encounter has observations');
    const complete = row.safetyConcern !== null && row.corrections !== null && row.reviewSeconds !== null;
    if (row.outcome !== 'CONFIRMED_TEST_CHART' || !complete || row.safetyConcern)
      unresolved.push(row.fixture);
    if (row.safetyConcern) safetyConcerns++;
    if (complete) {
      measured++;
      corrections += row.corrections!;
      reviewSeconds += row.reviewSeconds!;
    }
    counts[row.outcome]++;
  }
  return {
    revision,
    counts,
    measured,
    corrections: measured ? corrections : null,
    reviewSeconds: measured ? reviewSeconds : null,
    safetyConcerns,
    unresolved,
    stopExercise: counts.WRONG_CHART > 0 || safetyConcerns > 0,
    clinicalReleaseReady: false,
  };
}
