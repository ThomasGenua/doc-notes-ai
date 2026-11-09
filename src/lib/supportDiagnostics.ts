/** Allowlisted, in-memory technical observations only. Never accept an error,
 * URL, ID, request body, device label, transcript or user-entered description. */
export const DIAGNOSTIC_OPERATIONS = ['workspace', 'recording_upload', 'transcription', 'note_save', 'clinic_check', 'realtime'] as const;
export type DiagnosticOperation = typeof DIAGNOSTIC_OPERATIONS[number];
export const DIAGNOSTIC_OUTCOMES = ['http_error', 'network_error', 'timeout', 'connected', 'unavailable'] as const;
type DiagnosticOutcome = typeof DIAGNOSTIC_OUTCOMES[number];
interface Observation { at: string; operation: DiagnosticOperation; outcome: DiagnosticOutcome; httpStatus: number | null }
let observations: Observation[] = [];

export function clearSupportDiagnostics(): void { observations = []; }
export function recordDiagnostic(operation: DiagnosticOperation, outcome: DiagnosticOutcome, status?: number): void {
  // Runtime allowlists remain necessary even when callers have TypeScript types.
  if (!DIAGNOSTIC_OPERATIONS.includes(operation) || !DIAGNOSTIC_OUTCOMES.includes(outcome)) return;
  observations.push({ at: new Date().toISOString(), operation, outcome,
    httpStatus: Number.isInteger(status) && status! >= 400 && status! <= 599 ? status! : null });
  observations = observations.slice(-20);
}
export function recordRequestFailure(path: string, status?: number, method = 'POST'): void {
  const route = path.split('?')[0];
  const operation = /^\/scribe\/workspace\/(save|load|open|claim|close|takeover)$/.test(route) ? 'workspace'
    : /^\/scribe\/recordings\/(reserve|complete|reconcile|close)$/.test(route) ? 'recording_upload'
    : route === '/transcribe-audio' ? 'transcription'
    : route === '/data/clinical_notes' && ['POST', 'PATCH', 'PUT'].includes(method) ? 'note_save'
    : route === '/scribe/clinic-check' ? 'clinic_check' : null;
  if (operation) recordDiagnostic(operation, status ? 'http_error' : 'network_error', status);
}

export const STORAGE_RESULTS = ['not_checked', 'passed', 'not_configured', 'write_failed', 'verify_failed', 'cleanup_failed', 'unavailable'] as const;
export type StorageResult = typeof STORAGE_RESULTS[number];
export const CONNECTION_RESULTS = ['not_checked', 'connected', 'auth_required', 'rate_limited', 'unavailable', 'timeout'] as const;
export type ConnectionResult = typeof CONNECTION_RESULTS[number];
export interface ClinicSnapshot { checkedAt: string; api: ConnectionResult; storage: StorageResult; browserUpload?: StorageResult; realtime: ConnectionResult }
let clinicSnapshot: ClinicSnapshot | null = null;
export function rememberClinicSnapshot(value: ClinicSnapshot | null): void { clinicSnapshot = value; }

function iso(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) ? value : null;
}
function listed<T extends string>(values: readonly T[], value: unknown, fallback: T): T {
  return values.includes(value as T) ? value as T : fallback;
}

/** Construct a new object field by field: spreading runtime state can leak PHI. */
export function supportReport(input: {
  screen: unknown; online: boolean; desktop: boolean; recoveryReady: boolean; recoveryError: boolean;
  build?: { revision?: unknown; builtAt?: unknown; dirty?: unknown }; userAgent?: string;
}) {
  const ua = input.userAgent ?? '';
  const browser = /Edg\//.test(ua) ? 'edge' : /Chrome\//.test(ua) ? 'chrome'
    : /Firefox\//.test(ua) ? 'firefox' : /Safari\//.test(ua) ? 'safari' : 'other';
  const platform = /Android/.test(ua) ? 'android' : /iPhone|iPad/.test(ua) ? 'ios'
    : /Windows/.test(ua) ? 'windows' : /Macintosh/.test(ua) ? 'macos' : /Linux/.test(ua) ? 'linux' : 'other';
  const checks = clinicSnapshot;
  const cutoff = Date.now() - 30 * 60_000;
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    screen: listed(['scribe', 'note', 'day-closeout'] as const, input.screen, 'scribe'),
    build: { revision: typeof input.build?.revision === 'string' && /^[a-f0-9]{40}$/.test(input.build.revision) ? input.build.revision : 'unknown', builtAt: iso(input.build?.builtAt), dirty: typeof input.build?.dirty === 'boolean' ? input.build.dirty : null },
    client: { browser, platform, onlineHint: input.online === true, desktop: input.desktop === true,
      recovery: !input.desktop ? 'server_uploaded_audio_only' : input.recoveryError ? 'unavailable' : input.recoveryReady ? 'unlocked_not_tested' : 'locked' },
    clinicCheck: checks && iso(checks.checkedAt) ? {
      checkedAt: iso(checks.checkedAt), stale: Date.now() - Date.parse(checks.checkedAt) > 5 * 60_000,
      api: listed(CONNECTION_RESULTS, checks.api, 'unavailable'),
      storage: listed(STORAGE_RESULTS, checks.storage, 'unavailable'),
      browserUpload: listed(STORAGE_RESULTS, checks.browserUpload, 'not_checked'),
      realtime: listed(CONNECTION_RESULTS, checks.realtime, 'unavailable'),
    } : null,
    observations: observations.filter(row => Date.parse(row.at) >= cutoff).map(row => ({
      at: row.at, operation: row.operation, outcome: row.outcome, httpStatus: row.httpStatus,
    })),
    limits: ['technical_snapshot_only', 'synthetic_upload_not_real_recording', 'no_model_or_clinical_quality_test', 'no_emr_filing_test'],
  };
}

export function resetSupportSession(): void { clearSupportDiagnostics(); rememberClinicSnapshot(null); }
