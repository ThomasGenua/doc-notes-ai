import { dirname } from 'node:path';
import { z } from 'zod';
import { languageReleaseReport } from '../ai/evals/language-capture.js';
import { qualifyRecordings, recordingQualificationSchema } from '../ai/evals/recording-qualification.js';
import { PILOT_ACCEPTANCE } from './pilot-acceptance.js';
import {
  candidateSchema, digestSchema, pilotMetricReportSchema, scopeIdSchema, timestampSchema,
  type PilotMetricReport,
} from './pilot-metrics.js';
import {
  artifactReferenceSchema, EvidenceFileError, hashEvidenceFile, readEvidenceJson, verifyEvidenceFile,
  type ArtifactReference,
} from './evidence-files.js';

export const LOCAL_CHECK_IDS = [
  'checkout', 'install-web', 'install-api', 'lint', 'lint-debt', 'typecheck', 'test', 'build', 'bundle-scope', 'extension-package',
  'api-typecheck', 'api-test', 'database-setup', 'migrate', 'grant-roles',
  'check-schema', 'check-types', 'check-queries', 'db-test',
  'storage-create', 'e2e-environment', 'e2e-migrate', 'e2e-seed', 'e2e-build', 'e2e-shipped',
  'e2e-build-full', 'e2e-reseed', 'e2e-full', 'cleanup',
] as const;
export const MANUAL_GATE_IDS = [
  'hosted-ci', 'branch-protection', 'code-scanning', 'production-host', 'backup-restore',
  'mail-monitoring', 'emr-round-trip', 'synthetic-exercise', 'clinic-approval', 'privacy-approval', 'legal-approval',
] as const;
const freshnessRequired = new Set<string>([
  'hosted-ci', 'branch-protection', 'code-scanning', 'production-host', 'backup-restore', 'mail-monitoring',
]);

export const localCheckReportSchema = z.object({
  schemaVersion: z.literal(1), kind: z.literal('local-checks'), candidate: candidateSchema,
  runId: z.string().regex(/^[a-f0-9]{16}$/), startedAt: timestampSchema,
  finishedAt: timestampSchema.nullable(), outcome: z.enum(['running', 'passed', 'failed', 'blocked']),
  checks: z.array(z.object({
    id: z.enum(LOCAL_CHECK_IDS), status: z.enum(['not_run', 'running', 'blocked', 'passed', 'failed']),
    exitCode: z.number().int().min(0).max(255).nullable(),
    reason: z.enum([
      'not_started', 'command_failed', 'prerequisite_missing', 'disposable_environment_required',
      'unsafe_endpoint', 'skipped_by_request', 'dependency_failed', 'interrupted',
    ]).nullable(),
    startedAt: timestampSchema.nullable(), finishedAt: timestampSchema.nullable(), logHash: digestSchema.nullable(),
  }).strict()).max(LOCAL_CHECK_IDS.length),
  uncovered: z.array(z.enum(['container-images', 'native-ocr', 'deno', 'codeql', 'hosted-ci'])).length(5),
}).strict();
export type LocalCheckReport = z.infer<typeof localCheckReportSchema>;

export const readinessManifestSchema = z.object({
  schemaVersion: z.literal(1), stage: z.literal('pre-live'),
  candidate: candidateSchema, environmentId: scopeIdSchema, cohortId: scopeIdSchema,
  artifacts: z.object({
    localChecks: artifactReferenceSchema.optional(), metrics: artifactReferenceSchema.optional(),
    language: artifactReferenceSchema.optional(), recordings: artifactReferenceSchema.optional(),
  }).strict(),
  attestations: z.array(z.object({
    gate: z.enum(MANUAL_GATE_IDS), candidate: candidateSchema,
    environmentId: scopeIdSchema, cohortId: scopeIdSchema,
    outcome: z.enum(['passed', 'failed']), reviewer: z.string().trim().min(1).max(180),
    recordedAt: timestampSchema, validUntil: timestampSchema.optional(),
    evidence: artifactReferenceSchema,
  }).strict()).max(MANUAL_GATE_IDS.length),
}).strict();
export type ReadinessManifest = z.infer<typeof readinessManifestSchema>;

const capturedLanguageSchema = z.object({
  model: z.string().trim().min(1).max(180), revision: candidateSchema,
  fixtureHash: digestSchema, contractHash: digestSchema, capturedAt: timestampSchema,
  outputs: z.record(z.string().max(100), z.string().min(1).max(60_000)),
  captures: z.record(z.string().max(100), z.object({
    requestHash: digestSchema, outputHash: digestSchema, returnedModel: z.string().trim().min(1).max(180),
  }).strict()),
  reviews: z.array(z.object({
    caseId: z.string().min(1).max(100), reviewer: z.string().trim().min(1).max(180),
    reviewedAt: timestampSchema, outputHash: digestSchema, approved: z.boolean(), fixtureReviewed: z.boolean(),
  }).strict()).max(13),
}).strict().refine(value =>
  Object.keys(value.outputs).length <= 13 && Object.keys(value.captures).length <= 13
  && new Set(value.reviews.map(row => row.caseId)).size === value.reviews.length,
'Ambiguous language evidence');

export interface ReadinessGate {
  id: string;
  status: 'passed' | 'failed' | 'blocked' | 'not_run';
  source: 'local' | 'evidence' | 'attestation';
  reason: string;
}
const gate = (id: string, status: ReadinessGate['status'], reason: string, source: ReadinessGate['source'] = 'evidence'): ReadinessGate =>
  ({ id, status, source, reason });
const past = (value: string, now: number) => Date.parse(value) <= now;

export function evaluateLocalChecks(input: unknown, candidate: string, now = Date.now()): ReadinessGate {
  const parsed = localCheckReportSchema.safeParse(input);
  if (!parsed.success) return gate('local-software', 'failed', 'invalid_local_evidence', 'local');
  const data = parsed.data;
  if (data.candidate !== candidate) return gate('local-software', 'failed', 'candidate_mismatch', 'local');
  if (!data.finishedAt || data.outcome === 'running') return gate('local-software', 'blocked', 'run_unfinished', 'local');
  if (!past(data.finishedAt, now) || Date.parse(data.finishedAt) < Date.parse(data.startedAt)
    || new Set(data.checks.map(row => row.id)).size !== data.checks.length
    || new Set(data.uncovered).size !== 5) return gate('local-software', 'failed', 'invalid_local_evidence', 'local');
  for (const row of data.checks) {
    if ((row.startedAt && (Date.parse(row.startedAt) < Date.parse(data.startedAt) || !past(row.startedAt, now)))
      || (row.finishedAt && (Date.parse(row.finishedAt) > Date.parse(data.finishedAt)
        || Date.parse(row.finishedAt) < Date.parse(row.startedAt ?? data.startedAt)))
      || (row.status === 'passed' && (row.exitCode !== 0 || !row.startedAt || !row.finishedAt || !row.logHash || row.reason !== null))
      || (row.status === 'failed' && row.exitCode === 0)) {
      return gate('local-software', 'failed', 'invalid_check_result', 'local');
    }
  }
  if (data.checks.some(row => row.status === 'failed')) return gate('local-software', 'failed', 'check_failed', 'local');
  if (!LOCAL_CHECK_IDS.every(id => data.checks.some(row => row.id === id && row.status === 'passed'))) {
    return gate('local-software', 'blocked', 'checks_missing_or_skipped', 'local');
  }
  return data.outcome === 'passed' ? gate('local-software', 'passed', 'local_checks_complete', 'local')
    : gate('local-software', 'failed', 'inconsistent_run_outcome', 'local');
}

export function evaluatePilotMetrics(report: PilotMetricReport): ReadinessGate[] {
  const c = report.counts, v = report.values, bar = PILOT_ACCEPTANCE;
  const rate = (n: number, d: number) => d > 0 ? n / d : null;
  const measure = (id: string, value: number | null, passes: (value: number) => boolean) =>
    gate(id, value === null ? 'blocked' : passes(value) ? 'passed' : 'failed',
      value === null ? 'measurement_unavailable' : passes(value) ? 'threshold_met' : 'threshold_not_met');
  return [
    gate('synthetic-count', c.completedEncounters >= bar.syntheticEncounterCount
      ? 'passed' : 'blocked', 'minimum_ten_recorded_attached_and_approved_encounters'),
    measure('documentation-median', v.medianDocumentationMinutes, n => n <= bar.documentationTimeMedianMinutes),
    measure('documentation-p90', v.p90DocumentationMinutes, n => n <= bar.documentationTimeP90Minutes),
    measure('explicit-rejections', rate(c.rejected, c.drafted), n => n <= bar.criticalCorrectionRateMax),
    measure('draft-retention', c.measuredApprovals === c.approvedNotes ? v.meanAiAcceptanceRatio : null, n => n >= bar.aiAcceptanceMeanMin),
    measure('recording-failures', rate(c.failures, c.recordingsStarted), n => n <= bar.sessionFailureRateMax),
    measure('same-day-emr-handoff', rate(c.exportConfirmed, c.approvedNotes), n => n >= bar.exportConfirmedRateMin),
  ];
}

interface EvaluationOptions {
  directory: string;
  candidate: string;
  now?: number;
  local?: { directory: string; reference: ArtifactReference };
  localRunFailed?: boolean;
}

export async function evaluatePilotReadiness(input: unknown, options: EvaluationOptions) {
  const manifest = readinessManifestSchema.parse(input);
  const now = options.now ?? Date.now();
  if (manifest.candidate !== options.candidate) throw new Error('Manifest candidate mismatch');
  const gates: ReadinessGate[] = [];
  const digests: Array<{ category: string; sha256: string }> = [];
  let metrics: PilotMetricReport | null = null;
  const inspect = async (
    id: string, reference: ArtifactReference | undefined,
    inspectFile: (directory: string, reference: ArtifactReference) => Promise<void>,
    directory = options.directory,
  ) => {
    if (!reference) { gates.push(gate(id, 'not_run', 'evidence_missing')); return; }
    try {
      await inspectFile(directory, reference);
      digests.push({ category: id, sha256: reference.sha256 });
    } catch (error) {
      if (error instanceof EvidenceFileError || error instanceof z.ZodError) {
        gates.push(gate(id, 'failed', error instanceof EvidenceFileError ? error.code : 'invalid_evidence'));
      } else throw error;
    }
  };

  const local = options.local ?? (manifest.artifacts.localChecks
    ? { directory: options.directory, reference: manifest.artifacts.localChecks } : undefined);
  await inspect('local-software', local?.reference, async (directory, reference) => {
    const data = localCheckReportSchema.parse(await readEvidenceJson(directory, reference));
    const verdict = evaluateLocalChecks(data, options.candidate, now);
    const file = await verifyEvidenceFile(directory, reference);
    for (const row of data.checks) {
      if (row.logHash) {
        const log = await hashEvidenceFile(dirname(file.path), `logs/${row.id}.log`, 128 * 1024 * 1024, 0);
        if (log.sha256 !== row.logHash) throw new EvidenceFileError('hash_mismatch');
      }
    }
    gates.push(verdict);
  }, local?.directory);
  if (options.localRunFailed) {
    const row = gates.find(item => item.id === 'local-software');
    if (row && row.status === 'passed') Object.assign(row, { status: 'failed', reason: 'runner_exit_failed' });
    else if (row && row.status === 'not_run') Object.assign(row, { status: 'blocked', reason: 'local_runner_failed_or_unavailable', source: 'local' });
  }
  await inspect('pilot-metrics', manifest.artifacts.metrics, async (directory, reference) => {
    const data = pilotMetricReportSchema.parse(await readEvidenceJson(directory, reference));
    if (data.candidate !== options.candidate || data.environmentId !== manifest.environmentId
      || data.cohortId !== manifest.cohortId || !past(data.capturedAt, now)) {
      gates.push(gate('pilot-metrics', 'failed', 'metric_scope_mismatch')); return;
    }
    metrics = data;
    gates.push(gate('pilot-metrics', 'passed', 'scoped_synthetic_aggregates'), ...evaluatePilotMetrics(data));
  });
  await inspect('language', manifest.artifacts.language, async (directory, reference) => {
    const data = capturedLanguageSchema.parse(await readEvidenceJson(directory, reference));
    if (!past(data.capturedAt, now) || data.reviews.some(row => !past(row.reviewedAt, now))) {
      gates.push(gate('language', 'failed', 'future_language_evidence')); return;
    }
    const result = languageReleaseReport(data, options.candidate);
    gates.push(gate('language', result.releaseReady ? 'passed' : 'failed', result.releaseReady
      ? 'existing_language_contract_satisfied' : 'language_evidence_not_qualified'));
  });
  await inspect('recordings-and-devices', manifest.artifacts.recordings, async (directory, reference) => {
    const data = recordingQualificationSchema.parse(await readEvidenceJson(directory, reference));
    const file = await verifyEvidenceFile(directory, reference);
    const audio = new Map<string, string>();
    for (const row of data.recordings) {
      try {
        const original = await hashEvidenceFile(dirname(file.path), row.audioPath, 180 * 1024 * 1024);
        if (original.bytes >= 44) audio.set(row.id, original.sha256);
      } catch (error) {
        if (!(error instanceof EvidenceFileError)) throw error;
        // The existing evaluator explicitly fails every unverified recording.
      }
    }
    const result = qualifyRecordings(data, options.candidate, audio, now);
    gates.push(gate('recordings-and-devices', result.readyForSupervisedPilot ? 'passed' : 'failed',
      result.readyForSupervisedPilot ? 'existing_acoustic_and_device_contract_satisfied' : 'recording_or_device_evidence_not_qualified'));
  });
  for (const id of MANUAL_GATE_IDS) {
    const rows = manifest.attestations.filter(row => row.gate === id);
    const row = rows[0];
    if (!row) { gates.push(gate(id, 'not_run', 'human_evidence_missing', 'attestation')); continue; }
    if (rows.length !== 1 || row.candidate !== options.candidate || row.environmentId !== manifest.environmentId
      || row.cohortId !== manifest.cohortId || !past(row.recordedAt, now)
      || (freshnessRequired.has(id) && !row.validUntil)
      || (row.validUntil && (Date.parse(row.validUntil) <= now || Date.parse(row.validUntil) <= Date.parse(row.recordedAt)))) {
      gates.push(gate(id, 'failed', 'ambiguous_stale_or_mismatched_attestation', 'attestation')); continue;
    }
    await inspect(id, row.evidence, async (directory, reference) => {
      await verifyEvidenceFile(directory, reference);
      gates.push(gate(id, row.outcome, 'operator_attestation_not_independently_verified', 'attestation'));
    });
  }
  return {
    schemaVersion: 1 as const, stage: 'pre-live' as const, candidate: options.candidate,
    environmentId: manifest.environmentId, cohortId: manifest.cohortId,
    checkedAt: new Date(now).toISOString(),
    outcome: gates.some(row => row.status === 'failed') ? 'failed' as const
      : gates.every(row => row.status === 'passed') ? 'evidence_complete' as const : 'blocked' as const,
    gates, metrics, artifactDigests: digests,
    retention: { status: 'not_applicable_before_live_pilot', threshold: PILOT_ACCEPTANCE.clinicianRetentionMin },
    limitations: [
      'A complete evidence packet is not clinical, legal or deployment authorization.',
      'Manual attestations and synthetic-data classification are operator supplied; identity and authenticity are not independently verified.',
      'This is a candidate-bound snapshot, not live monitoring. Local checks do not replace hosted CI, container/OCR, Deno or CodeQL evidence.',
      'Draft retention and explicit rejections are workflow proxies, not clinical accuracy.',
    ],
  };
}
