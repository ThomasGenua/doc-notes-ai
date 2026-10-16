import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { LANGUAGE_CASES } from '../ai/evals/language-cases.js';
import { languageContractHash, languageRequests } from '../ai/evals/language-capture.js';
import { LANGUAGE_FIXTURE_HASH, outputHash } from '../ai/evals/language-score.js';
import {
  DEVICE_PROFILES, DEVICE_SCENARIOS, RECORDING_LANGUAGES, RECORDING_SCENARIOS,
  recordingEvidenceHash, type RecordingQualification,
} from '../ai/evals/recording-qualification.js';
import { hashEvidenceFile, readEvidenceJson, type ArtifactReference } from './evidence-files.js';
import {
  evaluateLocalChecks, evaluatePilotMetrics, evaluatePilotReadiness, LOCAL_CHECK_IDS, MANUAL_GATE_IDS,
  type LocalCheckReport, type ReadinessManifest,
} from './pilot-readiness.js';
import { pilotMetricReportSchema, type PilotMetricReport } from './pilot-metrics.js';
import { runPilotReleaseCommand } from './pilot-release-command.js';

const candidate = 'a'.repeat(40), time = '2026-01-01T12:00:00Z';
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
async function directory(t: TestContext) {
  const path = await mkdtemp(join(tmpdir(), 'gptdoc-evidence-test-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}
async function artifact(path: string, name: string, value: unknown): Promise<ArtifactReference> {
  const text = JSON.stringify(value);
  await writeFile(join(path, name), text);
  return { path: name, sha256: digest(text) };
}
function local(build = candidate): LocalCheckReport {
  return {
    schemaVersion: 1, kind: 'local-checks', candidate: build, runId: 'b'.repeat(16),
    startedAt: time, finishedAt: time, outcome: 'passed',
    checks: LOCAL_CHECK_IDS.map(id => ({
      id, status: 'passed', exitCode: 0, reason: null, startedAt: time, finishedAt: time, logHash: digest(''),
    })),
    uncovered: ['container-images', 'native-ocr', 'deno', 'codeql', 'hosted-ci'],
  };
}
function metrics(build = candidate): PilotMetricReport {
  return {
    schemaVersion: 1, kind: 'pilot-metrics', dataClass: 'synthetic', candidate: build,
    environmentId: 'unit-fixture', cohortId: 'fictional-cohort', capturedAt: time,
    window: { from: '2026-01-01T10:00:00Z', to: time, timeZone: 'America/Toronto' },
    scopeHash: 'b'.repeat(64), physicianCount: 1,
    counts: {
      completedEncounters: 10, sessionsAttached: 10, recordingsStarted: 10, failures: 0,
      drafted: 10, rejected: 0, approvedNotes: 10, measuredApprovals: 10, exportConfirmed: 10, activeClinicians: 1,
    },
    values: { medianDocumentationMinutes: 10, p90DocumentationMinutes: 20, meanAiAcceptanceRatio: 0.7 },
    retention: 'later_partner_expansion_gate',
  };
}
function emptyManifest(build = candidate): ReadinessManifest {
  return {
    schemaVersion: 1, stage: 'pre-live', candidate: build, environmentId: 'unit-fixture',
    cohortId: 'fictional-cohort', artifacts: {}, attestations: [],
  };
}

async function packet(t: TestContext, build = candidate) {
  const path = await directory(t), manifest = emptyManifest(build);
  await mkdir(join(path, 'logs'));
  for (const id of LOCAL_CHECK_IDS) await writeFile(join(path, 'logs', `${id}.log`), '');
  manifest.artifacts.localChecks = await artifact(path, 'local.json', local(build));
  manifest.artifacts.metrics = await artifact(path, 'metrics.json', metrics(build));
  const requests = languageRequests();
  const outputs = Object.fromEntries(LANGUAGE_CASES.map(row => [row.id, row.required.map(item => item.anyOf[0]).join('; ')]));
  manifest.artifacts.language = await artifact(path, 'language.json', {
    model: requests[0]!.request.model, revision: build, fixtureHash: LANGUAGE_FIXTURE_HASH,
    contractHash: languageContractHash(), capturedAt: time, outputs,
    captures: Object.fromEntries(requests.map(row => [row.caseId, {
      requestHash: outputHash(JSON.stringify(row.request)), outputHash: outputHash(outputs[row.caseId]!),
      returnedModel: 'synthetic-unit-fixture',
    }])),
    reviews: LANGUAGE_CASES.map(row => ({
      caseId: row.id, reviewer: 'Fictional unit-test reviewer; not an actual approval', reviewedAt: time,
      outputHash: outputHash(outputs[row.id]!), approved: true, fixtureReviewed: true,
    })),
  });
  const audio = Buffer.alloc(44);
  await writeFile(join(path, 'fixture.wav'), audio);
  const recordings: RecordingQualification = { schemaVersion: 1, dataClass: 'synthetic', build, recordings: [], devices: [] };
  for (const language of RECORDING_LANGUAGES) for (const scenario of RECORDING_SCENARIOS) {
    const row: RecordingQualification['recordings'][number] = {
      id: `${language}-${scenario}`, language, scenario, audioPath: 'fixture.wav', audioHash: digest(audio),
      provider: 'unit-fixture', model: 'unit-fixture', capturedBy: 'Fictional actor', capturedAt: time,
      transcript: '5 mg; denies chest pain; patient has cough', note: '5 mg; denies chest pain; patient has cough',
      checks: (['transcript', 'note'] as const).flatMap(field => [
        { field, kind: 'dose' as const, text: '5 mg', present: true },
        { field, kind: 'negation' as const, text: 'denies chest pain', present: true },
        { field, kind: 'speaker' as const, text: 'patient has cough', present: true },
      ]),
      processingSeconds: 1, correctionSeconds: 1, reviews: [],
    };
    row.reviews = (['clinician', 'fluent-reviewer'] as const).map(role => ({
      reviewer: 'Synthetic test fixture, not a clinical approval', role, language,
      evidenceHash: recordingEvidenceHash(build, row), reviewedAt: time,
      listenedToOriginal: true, criticalErrors: 0, approved: true,
    }));
    recordings.recordings.push(row);
  }
  for (const profile of DEVICE_PROFILES) for (const scenario of DEVICE_SCENARIOS) {
    recordings.devices.push({
      profile, scenario, build, operator: 'Fictional test operator', observer: 'Fictional test observer',
      device: 'Unit fixture only', browserVersion: 'fixture', microphone: 'fixture', audioOutput: 'fixture',
      performedAt: time, physicalClinicDevice: true, outcome: 'passed', evidenceReference: 'unit-test-only', deviations: '',
    });
  }
  manifest.artifacts.recordings = await artifact(path, 'recordings.json', recordings);
  const attestation = await artifact(path, 'attestation.json', { classification: 'unit-test-fixture-not-approval' });
  manifest.attestations = MANUAL_GATE_IDS.map(gate => ({
    gate, candidate: build, environmentId: manifest.environmentId, cohortId: manifest.cohortId,
    outcome: 'passed', reviewer: 'Fictional test reviewer', recordedAt: time, validUntil: '2099-01-01T00:00:00Z',
    evidence: attestation,
  }));
  return { path, manifest, recordings };
}

test('a complete synthetic fixture satisfies the contract without authorizing clinical use', async t => {
  const fixture = await packet(t);
  const report = await evaluatePilotReadiness(fixture.manifest, { directory: fixture.path, candidate });
  assert.equal(report.outcome, 'evidence_complete');
  assert.ok(report.gates.every(row => row.status === 'passed'));
  assert.equal(report.retention.status, 'not_applicable_before_live_pilot');
  assert.ok(report.limitations.some(row => row.includes('not clinical, legal or deployment authorization')));
  const serialized = JSON.stringify(report);
  for (const excluded of ['5 mg', 'Fictional test reviewer', 'fixture.wav', 'listenedToOriginal']) {
    assert.ok(!serialized.includes(excluded), excluded);
  }
});

test('no evidence and local-only success remain blocked', async t => {
  const path = await directory(t), manifest = emptyManifest();
  assert.equal((await evaluatePilotReadiness(manifest, { directory: path, candidate })).outcome, 'blocked');
  const fixture = await packet(t);
  fixture.manifest.attestations = [];
  const report = await evaluatePilotReadiness(fixture.manifest, { directory: fixture.path, candidate });
  assert.equal(report.outcome, 'blocked');
  assert.equal(report.gates.find(row => row.id === 'local-software')?.status, 'passed');
  assert.equal(report.gates.find(row => row.id === 'hosted-ci')?.status, 'not_run');
});

test('local skips, missing steps, duplicate IDs, failed setup and interrupted runs cannot pass', () => {
  for (const modify of [
    (data: LocalCheckReport) => { data.checks.pop(); },
    (data: LocalCheckReport) => { data.checks[0] = { ...data.checks[1]! }; },
    (data: LocalCheckReport) => { data.checks[0]!.status = 'blocked'; data.checks[0]!.reason = 'skipped_by_request'; },
    (data: LocalCheckReport) => { data.checks[0]!.status = 'failed'; data.checks[0]!.exitCode = 2; },
    (data: LocalCheckReport) => { data.finishedAt = null; data.outcome = 'running'; },
    (data: LocalCheckReport) => { data.candidate = 'c'.repeat(40); },
    (data: LocalCheckReport) => { data.checks[0]!.finishedAt = '2999-01-01T00:00:00Z'; },
    (data: LocalCheckReport) => { data.checks[0]!.exitCode = 1; },
    (data: LocalCheckReport) => { data.outcome = 'blocked'; },
  ]) {
    const data = local(); modify(data);
    assert.notEqual(evaluateLocalChecks(data, candidate).status, 'passed');
  }
});

test('a failed runner exit cannot be replaced by a superficially green artifact', async t => {
  const fixture = await packet(t);
  const report = await evaluatePilotReadiness(fixture.manifest, { directory: fixture.path, candidate, localRunFailed: true });
  assert.equal(report.gates.find(row => row.id === 'local-software')?.reason, 'runner_exit_failed');
  assert.equal(report.outcome, 'failed');
});

test('modified logs and artifact hashes fail explicitly without printing their contents', async t => {
  const fixture = await packet(t);
  await writeFile(join(fixture.path, 'logs', 'test.log'), 'secret-do-not-print');
  let report = await evaluatePilotReadiness(fixture.manifest, { directory: fixture.path, candidate });
  assert.equal(report.gates.find(row => row.id === 'local-software')?.reason, 'hash_mismatch');
  assert.ok(!JSON.stringify(report).includes('secret-do-not-print'));
  fixture.manifest.artifacts.metrics!.sha256 = 'f'.repeat(64);
  report = await evaluatePilotReadiness(fixture.manifest, { directory: fixture.path, candidate });
  assert.equal(report.gates.find(row => row.id === 'pilot-metrics')?.reason, 'hash_mismatch');
});

test('manual attestations require unique matching scope, real evidence and current operational validity', async t => {
  const fixture = await packet(t);
  for (const modify of [
    (manifest: ReadinessManifest) => { manifest.attestations[0]!.candidate = 'b'.repeat(40); },
    (manifest: ReadinessManifest) => { manifest.attestations[0]!.environmentId = 'another-environment'; },
    (manifest: ReadinessManifest) => { manifest.attestations[0]!.cohortId = 'another-cohort'; },
    (manifest: ReadinessManifest) => { manifest.attestations[0]!.recordedAt = '2999-01-01T00:00:00Z'; },
    (manifest: ReadinessManifest) => { manifest.attestations[0]!.validUntil = time; },
    (manifest: ReadinessManifest) => { delete manifest.attestations[0]!.validUntil; },
    (manifest: ReadinessManifest) => { manifest.attestations[1] = structuredClone(manifest.attestations[0]!); },
    (manifest: ReadinessManifest) => { manifest.attestations[0]!.outcome = 'failed'; },
    (manifest: ReadinessManifest) => { manifest.attestations[0]!.evidence.path = 'missing.json'; },
  ]) {
    const manifest = structuredClone(fixture.manifest); modify(manifest);
    const report = await evaluatePilotReadiness(manifest, { directory: fixture.path, candidate });
    assert.notEqual(report.outcome, 'evidence_complete');
    assert.notEqual(report.gates.find(row => row.id === 'hosted-ci')?.status, 'passed');
  }
});

test('changed audio and missing physical-device evidence retain the existing qualification gates', async t => {
  const fixture = await packet(t);
  await writeFile(join(fixture.path, 'fixture.wav'), Buffer.alloc(44, 1));
  let report = await evaluatePilotReadiness(fixture.manifest, { directory: fixture.path, candidate });
  assert.equal(report.gates.find(row => row.id === 'recordings-and-devices')?.status, 'failed');
  await writeFile(join(fixture.path, 'fixture.wav'), Buffer.alloc(44));
  fixture.recordings.devices.pop();
  fixture.manifest.artifacts.recordings = await artifact(fixture.path, 'recordings.json', fixture.recordings);
  report = await evaluatePilotReadiness(fixture.manifest, { directory: fixture.path, candidate });
  assert.equal(report.gates.find(row => row.id === 'recordings-and-devices')?.status, 'failed');
});

test('missing or duplicate language reviews do not become clinical evidence', async t => {
  const fixture = await packet(t);
  const data = JSON.parse(await readFile(join(fixture.path, 'language.json'), 'utf8')) as {
    reviews: Array<{ caseId: string }>;
  };
  data.reviews[1] = { ...data.reviews[0]! };
  fixture.manifest.artifacts.language = await artifact(fixture.path, 'language.json', data);
  const report = await evaluatePilotReadiness(fixture.manifest, { directory: fixture.path, candidate });
  assert.equal(report.gates.find(row => row.id === 'language')?.status, 'failed');
});

test('candidate, environment and cohort metric mismatches stay visible', async t => {
  const fixture = await packet(t);
  for (const field of ['candidate', 'environmentId', 'cohortId'] as const) {
    const value = metrics();
    value[field] = field === 'candidate' ? 'f'.repeat(40) : 'other';
    fixture.manifest.artifacts.metrics = await artifact(fixture.path, 'metrics.json', value);
    const report = await evaluatePilotReadiness(fixture.manifest, { directory: fixture.path, candidate });
    assert.equal(report.gates.find(row => row.id === 'pilot-metrics')?.reason, 'metric_scope_mismatch');
  }
  await assert.rejects(evaluatePilotReadiness(fixture.manifest, { directory: fixture.path, candidate: 'f'.repeat(40) }));
});

test('zero events, incomplete measurement and invalid denominators never imply acceptance', () => {
  const value = metrics();
  for (const key of Object.keys(value.counts) as Array<keyof typeof value.counts>) value.counts[key] = 0;
  value.values = { medianDocumentationMinutes: null, p90DocumentationMinutes: null, meanAiAcceptanceRatio: null };
  assert.ok(pilotMetricReportSchema.safeParse(value).success);
  assert.ok(evaluatePilotMetrics(value).every(row => row.status === 'blocked'));
  const incomplete = metrics(); incomplete.counts.measuredApprovals = 1;
  assert.equal(evaluatePilotMetrics(incomplete).find(row => row.id === 'draft-retention')?.status, 'blocked');
  const invalid = metrics(); invalid.counts.exportConfirmed = 11;
  assert.equal(pilotMetricReportSchema.safeParse(invalid).success, false);
});

test('exact published metric thresholds are inclusive, with failures on the wrong side', () => {
  const value = metrics();
  value.counts = {
    ...value.counts, recordingsStarted: 20, failures: 1, drafted: 20, rejected: 2,
    approvedNotes: 20, measuredApprovals: 20, exportConfirmed: 19,
  };
  assert.ok(evaluatePilotMetrics(value).every(row => row.status === 'passed'));
  value.values.medianDocumentationMinutes = 10.01;
  value.values.p90DocumentationMinutes = 20.01;
  value.values.meanAiAcceptanceRatio = 0.699;
  value.counts.failures = 2; value.counts.rejected = 3; value.counts.exportConfirmed = 18;
  assert.equal(evaluatePilotMetrics(value).filter(row => row.status === 'failed').length, 6);
  value.counts.completedEncounters = 9;
  assert.equal(evaluatePilotMetrics(value)[0]!.status, 'blocked');
});

test('evidence paths cannot escape the packet, and invalid JSON is redacted', async t => {
  const path = await directory(t);
  for (const name of ['../outside', 'C:\\outside\\secret', '/outside/secret']) {
    await assert.rejects(hashEvidenceFile(path, name), /unsafe_path/);
  }
  await writeFile(join(path, 'bad.json'), 'PRIVATE INVALID INPUT');
  await assert.rejects(readEvidenceJson(path, { path: 'bad.json', sha256: digest('PRIVATE INVALID INPUT') }), /invalid_json/);
});

test('CLI persists a blocked report for a clean fixture and rejects dirty or wrong-source checks', async t => {
  const path = await directory(t), root = join(path, 'repo');
  await mkdir(root);
  execFileSync('git', ['init', '--quiet', root]);
  await writeFile(join(root, 'fixture.txt'), 'synthetic checkout');
  execFileSync('git', ['-C', root, 'add', 'fixture.txt']);
  execFileSync('git', ['-C', root, '-c', 'user.name=Test fixture', '-c', 'user.email=fixture@example.test',
    'commit', '--quiet', '-m', 'Synthetic test fixture\n\nCo-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>']);
  const build = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const manifest = join(path, 'packet.json');
  await writeFile(manifest, JSON.stringify(emptyManifest(build)));
  const output = join(path, 'report');
  t.mock.method(console, 'log', () => undefined);
  t.mock.method(console, 'error', () => undefined);
  assert.equal(await runPilotReleaseCommand(['--manifest', manifest, '--output', output, '--evidence-only'], root), 1);
  const result = JSON.parse(await readFile(join(output, 'readiness.json'), 'utf8')) as { outcome: string; candidate: string };
  assert.equal(result.outcome, 'blocked'); assert.equal(result.candidate, build);
  assert.equal(await runPilotReleaseCommand(['--manifest', manifest, '--candidate', candidate, '--evidence-only'], root), 2);
  assert.equal(await runPilotReleaseCommand(['--manifest', manifest, '--output', join(root, 'evidence'), '--evidence-only'], root), 2);
  const previous = await packet(t, build);
  const previousManifest = join(previous.path, 'packet.json');
  await writeFile(previousManifest, JSON.stringify(previous.manifest));
  const failedOutput = join(path, 'failed-run');
  assert.equal(await runPilotReleaseCommand(['--manifest', previousManifest, '--output', failedOutput], root), 1);
  const failed = JSON.parse(await readFile(join(failedOutput, 'readiness.json'), 'utf8')) as {
    outcome: string; gates: Array<{ id: string; status: string; reason: string }>;
  };
  assert.equal(failed.outcome, 'blocked');
  assert.equal(failed.gates.find(row => row.id === 'local-software')?.reason, 'local_runner_failed_or_unavailable');
  await writeFile(join(root, 'fixture.txt'), 'changed');
  assert.equal(await runPilotReleaseCommand(['--manifest', manifest, '--evidence-only'], root), 2);
});
