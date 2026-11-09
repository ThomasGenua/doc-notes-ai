import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordDiagnostic, recordRequestFailure, rememberClinicSnapshot, resetSupportSession, supportReport, type ClinicSnapshot } from './supportDiagnostics';

const input = { screen: 'scribe', online: true, desktop: false, recoveryReady: false, recoveryError: false };
afterEach(() => { resetSupportSession(); vi.useRealTimers(); });
describe('allowlisted local support report', () => {
  it('does not copy source objects, patient details, IDs, URLs, raw errors or arbitrary build strings', () => {
    const poison = 'PATIENT-SECRET https://storage.invalid/signed?token=SECRET';
    rememberClinicSnapshot({ checkedAt: '2026-11-03T00:00:00.000Z', api: poison, storage: poison, browserUpload: poison, realtime: poison,
      patient: poison } as unknown as ClinicSnapshot);
    recordDiagnostic(poison as 'workspace', 'http_error', 500);
    recordRequestFailure(`/data/patients?id=${poison}`, 500);
    recordRequestFailure(`/scribe/workspace/save?patient=${poison}`, 503);
    const report = supportReport({ ...input, screen: poison, userAgent: `Chrome/120 ${poison}`, build: { revision: poison, builtAt: poison } });
    expect(JSON.stringify(report)).not.toContain(poison);
    expect(report.build).toEqual({ revision: 'unknown', builtAt: null, dirty: null });
    expect(report.observations).toHaveLength(1);
    expect(report.observations[0]).toMatchObject({ operation: 'workspace', outcome: 'http_error', httpStatus: 503 });
    expect(report.clinicCheck?.storage).toBe('unavailable');
    expect(report.clinicCheck?.browserUpload).toBe('not_checked');
    expect(report.client.browser).toBe('chrome');
  });
  it('bounds observations to twenty, drops old history and resets across sessions', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-03T00:00:00Z'));
    for (let i = 0; i < 25; i++) recordDiagnostic('transcription', 'network_error');
    expect(supportReport(input).observations).toHaveLength(20);
    vi.advanceTimersByTime(30 * 60_000 + 1);
    expect(supportReport(input).observations).toHaveLength(0);
    rememberClinicSnapshot({ checkedAt: new Date().toISOString(), api: 'connected', storage: 'passed', realtime: 'connected' });
    recordDiagnostic('workspace', 'http_error', 1000);
    expect(supportReport(input).observations[0].httpStatus).toBeNull();
    resetSupportSession(); expect(supportReport(input).clinicCheck).toBeNull();
    expect(supportReport(input).observations).toEqual([]);
  });
  it('marks stale observations and never equates an unlocked native vault to tested durability', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-03T00:06:00Z'));
    rememberClinicSnapshot({ checkedAt: '2026-11-03T00:00:00.000Z', api: 'connected', storage: 'passed', realtime: 'connected' });
    const report = supportReport({ ...input, desktop: true, recoveryReady: true });
    expect(report.clinicCheck?.stale).toBe(true);
    expect(report.client.recovery).toBe('unlocked_not_tested');
    expect(supportReport({ ...input, desktop: true, recoveryReady: true, recoveryError: true }).client.recovery).toBe('unavailable');
    expect(report.limits).toContain('synthetic_upload_not_real_recording');
  });
});
