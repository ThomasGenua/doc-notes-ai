import { createHash } from 'node:crypto';
import { z } from 'zod';

export const RECORDING_LANGUAGES = ['en', 'fr', 'es', 'pt', 'zh', 'ja', 'it'] as const;
export const RECORDING_SCENARIOS = ['dose-negation', 'speaker-switch'] as const;
export const DEVICE_PROFILES = ['desktop-chrome', 'desktop-edge', 'ios-safari', 'android-chrome'] as const;
export const DEVICE_SCENARIOS = ['capture-playback-export', 'audio-focus-interruption', 'network-retry', 'reload-recovery', 'two-tab-conflict', 'keyboard-zoom'] as const;
const name = z.string().trim().min(1).max(180);
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const timestamp = z.string().datetime({ offset: true });
const review = z.object({
  reviewer: name, role: z.enum(['clinician', 'fluent-reviewer']), language: z.enum(RECORDING_LANGUAGES),
  evidenceHash: sha, reviewedAt: timestamp, listenedToOriginal: z.literal(true),
  criticalErrors: z.number().int().min(0).max(1000), approved: z.boolean(),
}).strict();
const recording = z.object({
  id: name, language: z.enum(RECORDING_LANGUAGES), scenario: z.enum(RECORDING_SCENARIOS),
  audioPath: z.string().min(1).max(240), audioHash: sha,
  provider: name, model: name, capturedBy: name, capturedAt: timestamp,
  transcript: z.string().min(1).max(100_000), note: z.string().min(1).max(100_000),
  // The fixture author supplies expected facts before capture. These exact
  // checks are a regression aid, not a substitute for clinical judgment.
  checks: z.array(z.object({ field: z.enum(['transcript', 'note']), kind: z.enum(['dose', 'negation', 'speaker']),
    text: z.string().trim().min(1).max(300), present: z.boolean() }).strict()).min(3).max(100),
  processingSeconds: z.number().finite().min(0).max(86_400),
  correctionSeconds: z.number().finite().min(0).max(86_400), reviews: z.array(review).max(10),
}).strict();
const device = z.object({
  profile: z.enum(DEVICE_PROFILES), scenario: z.enum(DEVICE_SCENARIOS),
  build: z.string().regex(/^[a-f0-9]{40}$/), operator: name, observer: name,
  device: name, browserVersion: name, microphone: name, audioOutput: name,
  performedAt: timestamp, physicalClinicDevice: z.literal(true),
  outcome: z.enum(['passed', 'failed']), evidenceReference: z.string().trim().min(1).max(500),
  deviations: z.string().max(3000),
}).strict();
export const recordingQualificationSchema = z.object({
  schemaVersion: z.literal(1), dataClass: z.literal('synthetic'),
  build: z.string().regex(/^[a-f0-9]{40}$/),
  recordings: z.array(recording).max(100), devices: z.array(device).max(100),
}).strict();
export type RecordingQualification = z.infer<typeof recordingQualificationSchema>;
export type RecordingEvidence = RecordingQualification['recordings'][number];
export function recordingEvidenceHash(build: string, item: RecordingEvidence): string {
  // Bind reviews to the actual recording identity, provider/version, expected
  // facts, captured outputs and timings. Local file paths may be relocated.
  const { reviews: _reviews, audioPath: _audioPath, ...evidence } = item;
  return createHash('sha256').update(JSON.stringify({ build, ...evidence })).digest('hex');
}
const validTime = (value: string, now: number) => Number.isFinite(Date.parse(value)) && Date.parse(value) <= now;
const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, ' ').trim();
function containsFact(value: string, text: string) {
  const expected = normalize(text), escaped = expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // A 5 mg check must not accept 15 mg or 0.5 mg. Other wording checks remain
  // exact phrase screens; reviewers assess attribution and clinical meaning.
  const before = /^\d/.test(expected) ? '(?<![\\p{N}.,])' : '';
  const after = /[A-Za-z]$/.test(expected) ? '(?![\\p{L}\\p{N}])' : '';
  return new RegExp(`${before}${escaped}${after}`, 'u').test(normalize(value));
}

/** Offline evidence validation only. Never calls a provider or enables AI. */
export function qualifyRecordings(input: unknown, expectedBuild: string, verifiedAudio: ReadonlyMap<string, string>, now = Date.now()) {
  const parsed = recordingQualificationSchema.safeParse(input);
  if (!parsed.success || !/^[a-f0-9]{40}$/.test(expectedBuild)) {
    return { acoustic: 'FAILED', device: 'NOT_RUN', emr: 'NOT_RUN', issues: ['Invalid qualification manifest or build identity.'], cases: [], readyForSupervisedPilot: false };
  }
  const data = parsed.data;
  const issues: string[] = [];
  if (data.build !== expectedBuild) issues.push('Qualification evidence belongs to another build.');
  const cases = RECORDING_LANGUAGES.flatMap(language => RECORDING_SCENARIOS.map(scenario => {
    const matches = data.recordings.filter(row => row.language === language && row.scenario === scenario);
    const failures: string[] = [];
    if (matches.length === 0) return { language, scenario, status: 'NOT_RUN', issues: ['No captured recording evidence.'] };
    if (matches.length !== 1) return { language, scenario, status: 'FAILED', issues: ['Ambiguous duplicate recording evidence.'] };
    const row = matches[0]!;
    if (data.recordings.filter(other => other.id === row.id).length !== 1) failures.push('Recording ID is not unique.');
    if (verifiedAudio.get(row.id) !== row.audioHash) failures.push('Original recording bytes were not verified.');
    if (!validTime(row.capturedAt, now)) failures.push('Capture time is invalid or in the future.');
    const requiredKinds = scenario === 'dose-negation' ? ['dose', 'negation'] : ['speaker'];
    for (const field of ['transcript', 'note'] as const) for (const kind of requiredKinds) {
      if (!row.checks.some(check => check.field === field && check.kind === kind)) failures.push(`Missing ${field} ${kind} check.`);
    }
    let failedChecks = 0;
    for (const check of row.checks) if (containsFact(row[check.field], check.text) !== check.present) failedChecks++;
    if (failedChecks) failures.push(`${failedChecks} exact expected-fact checks failed.`);
    const hash = recordingEvidenceHash(data.build, row);
    for (const role of ['clinician', 'fluent-reviewer'] as const) {
      const reviews = row.reviews.filter(item => item.role === role);
      if (reviews.length !== 1) { failures.push(`One bound ${role} review is required.`); continue; }
      const item = reviews[0]!;
      if (item.language !== language || item.evidenceHash !== hash || !validTime(item.reviewedAt, now)
        || Date.parse(item.reviewedAt) < Date.parse(row.capturedAt) || !item.approved || item.criticalErrors !== 0) {
        failures.push(`${role} review is unapproved, stale, or reports critical errors.`);
      }
    }
    return { language, scenario, status: failures.length ? 'FAILED' : 'VALIDATED', issues: failures,
      failedChecks, processingSeconds: row.processingSeconds, correctionSeconds: row.correctionSeconds };
  }));
  const deviceCases = DEVICE_PROFILES.flatMap(profile => DEVICE_SCENARIOS.map(scenario => {
    const matches = data.devices.filter(row => row.profile === profile && row.scenario === scenario);
    if (!matches.length) return { profile, scenario, status: 'NOT_RUN' };
    const row = matches[0]!;
    return { profile, scenario, status: matches.length === 1 && row.build === expectedBuild && row.outcome === 'passed'
      && !row.deviations.trim() && validTime(row.performedAt, now) ? 'VALIDATED' : 'FAILED' };
  }));
  const gate = (statuses: string[]) => statuses.every(status => status === 'VALIDATED') ? 'VALIDATED'
    : statuses.some(status => status === 'FAILED') ? 'FAILED' : 'NOT_RUN';
  const acoustic = issues.length ? 'FAILED' : gate(cases.map(item => item.status));
  const deviceGate = issues.length ? 'FAILED' : gate(deviceCases.map(item => item.status));
  return { build: expectedBuild, acoustic, device: deviceGate, emr: 'NOT_RUN', issues, cases, deviceCases,
    readyForSupervisedPilot: acoustic === 'VALIDATED' && deviceGate === 'VALIDATED',
    scope: 'Synthetic evidence and named human attestations only; not a production, privacy, legal, or EMR release approval.' };
}
