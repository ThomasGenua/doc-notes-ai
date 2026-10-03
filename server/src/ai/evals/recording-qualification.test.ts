import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qualifyRecordings, recordingEvidenceHash, RECORDING_LANGUAGES, RECORDING_SCENARIOS, DEVICE_PROFILES, DEVICE_SCENARIOS, type RecordingQualification } from './recording-qualification.js';
const build = 'a'.repeat(40), audioHash = 'b'.repeat(64), time = '2026-01-01T12:00:00Z';
function fixture(): RecordingQualification {
  const data: RecordingQualification = { schemaVersion: 1, dataClass: 'synthetic', build, recordings: [], devices: [] };
  for (const language of RECORDING_LANGUAGES) for (const scenario of RECORDING_SCENARIOS) {
    const row: RecordingQualification['recordings'][number] = { id: `${language}-${scenario}`, language, scenario,
      audioPath: 'synthetic.wav', audioHash, provider: 'synthetic-unit-fixture', model: 'fixture-only', capturedBy: 'Test actor', capturedAt: time,
      transcript: '5 mg; denies chest pain; patient has cough', note: '5 mg; denies chest pain; patient has cough',
      checks: ['transcript', 'note'].flatMap(field => [
        { field: field as 'transcript' | 'note', kind: 'dose' as const, text: '5 mg', present: true },
        { field: field as 'transcript' | 'note', kind: 'negation' as const, text: 'denies chest pain', present: true },
        { field: field as 'transcript' | 'note', kind: 'speaker' as const, text: 'patient has cough', present: true },
      ]), processingSeconds: 12, correctionSeconds: 8, reviews: [] };
    row.reviews = ['clinician', 'fluent-reviewer'].map(role => ({ reviewer: 'Synthetic reviewer', role: role as 'clinician' | 'fluent-reviewer',
      language, evidenceHash: recordingEvidenceHash(build, row), reviewedAt: time, listenedToOriginal: true, criticalErrors: 0, approved: true }));
    data.recordings.push(row);
  }
  for (const profile of DEVICE_PROFILES) for (const scenario of DEVICE_SCENARIOS) data.devices.push({ profile, scenario, build, operator: 'Test operator', observer: 'Test observer',
    device: 'Synthetic unit fixture, not a physical test', browserVersion: 'fixture', microphone: 'fixture', audioOutput: 'fixture',
    performedAt: time, physicalClinicDevice: true, outcome: 'passed', evidenceReference: 'unit-test-only', deviations: '' });
  return data;
}
const verified = (data: RecordingQualification) => new Map(data.recordings.map(row => [row.id, audioHash]));
test('empty evidence stays NOT_RUN across all languages and devices', () => {
  const result = qualifyRecordings({ schemaVersion: 1, dataClass: 'synthetic', build, recordings: [], devices: [] }, build, new Map());
  assert.equal(result.acoustic, 'NOT_RUN'); assert.equal(result.device, 'NOT_RUN'); assert.equal(result.emr, 'NOT_RUN');
  assert.equal(result.cases.length, 14); assert.equal(result.deviceCases?.length, 24); assert.equal(result.readyForSupervisedPilot, false);
});
test('validates bounded evidence without making a production or EMR claim', () => {
  const data = fixture(), result = qualifyRecordings(data, build, verified(data));
  assert.equal(result.acoustic, 'VALIDATED'); assert.equal(result.device, 'VALIDATED'); assert.equal(result.emr, 'NOT_RUN');
  assert.equal(result.readyForSupervisedPilot, true); assert.match(result.scope!, /not a production/);
});
test('missing audio, exact critical facts, human review or matching build fails closed', () => {
  for (const mutate of [
    (data: RecordingQualification) => { data.recordings[0]!.audioHash = 'c'.repeat(64); },
    (data: RecordingQualification) => { data.recordings[0]!.note = '50 mg; denies chest pain; patient has cough'; },
    (data: RecordingQualification) => { data.recordings[0]!.reviews = []; },
    (data: RecordingQualification) => { data.recordings[0]!.reviews[0]!.criticalErrors = 1; },
    (data: RecordingQualification) => { data.build = 'c'.repeat(40); },
    (data: RecordingQualification) => { data.recordings.push(data.recordings[0]!); },
    (data: RecordingQualification) => { data.recordings[0]!.checks = []; },
  ]) { const data = fixture(); mutate(data); assert.equal(qualifyRecordings(data, build, verified(data)).readyForSupervisedPilot, false); }
});
test('changing expected facts, outputs, model or timing invalidates prior review hashes', () => {
  for (const field of ['transcript', 'note', 'model', 'capturedBy'] as const) {
    const data = fixture(); data.recordings[0]![field] += ' changed';
    assert.equal(qualifyRecordings(data, build, verified(data)).acoustic, 'FAILED');
  }
  const data = fixture(); data.recordings[0]!.reviews[0]!.reviewedAt = '2025-01-01T00:00:00Z';
  assert.equal(qualifyRecordings(data, build, verified(data)).acoustic, 'FAILED');
});
test('a dose screen does not mistake 15 mg or 0.5 mg for the expected 5 mg', () => {
  for (const amount of ['15 mg', '0.5 mg']) {
    const data = fixture(), row = data.recordings[0]!; row.note = row.note.replace('5 mg', amount);
    // Rebind the synthetic reviews to isolate the deterministic dose screen.
    for (const review of row.reviews) review.evidenceHash = recordingEvidenceHash(build, row);
    const result = qualifyRecordings(data, build, verified(data));
    assert.equal(result.cases[0]!.status, 'FAILED'); assert.ok((result.cases[0]!.failedChecks ?? 0) > 0);
  }
});
test('failed, missing, duplicate, future or another-build device exercises cannot pass', () => {
  for (const mutate of [
    (data: RecordingQualification) => { data.devices.pop(); },
    (data: RecordingQualification) => { data.devices[0]!.outcome = 'failed'; },
    (data: RecordingQualification) => { data.devices[0]!.build = 'c'.repeat(40); },
    (data: RecordingQualification) => { data.devices[0]!.deviations = 'Lost recording'; },
    (data: RecordingQualification) => { data.devices[0]!.performedAt = '2099-01-01T00:00:00Z'; },
    (data: RecordingQualification) => { data.devices.push(data.devices[0]!); },
  ]) { const data = fixture(); mutate(data); assert.equal(qualifyRecordings(data, build, verified(data)).readyForSupervisedPilot, false); }
});
