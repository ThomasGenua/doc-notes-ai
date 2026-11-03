import { afterEach, expect, it, vi } from 'vitest';
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
async function client() {
  vi.resetModules();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ accessToken: 'SECRET-TOKEN', user: { id: 'owner-a', email: 'private@example.invalid' } }), { status: 200 })));
  const api = await import('./client');
  await api.api.auth.signInWithPassword({ email: 'private@example.invalid', password: 'SECRET-PASSWORD' });
  return api;
}
it('closes a dedicated handshake after success, sends no subscriptions and excludes its credential URL', async () => {
  const api = await client(), close = vi.fn();
  vi.stubGlobal('WebSocket', class { onopen: (() => void) | null = null; onerror = null; onclose = null; close = close;
    constructor() { queueMicrotask(() => this.onopen?.()); }
  });
  expect(await api.checkRealtimeConnection(new AbortController().signal)).toBe('connected');
  expect(close).toHaveBeenCalledTimes(1);
  const { supportReport } = await import('../supportDiagnostics');
  const report = JSON.stringify(supportReport({ screen: 'scribe', online: true, desktop: false, recoveryReady: false, recoveryError: false }));
  expect(report).not.toContain('SECRET'); expect(report).not.toContain('private@example'); expect(report).not.toContain('token=');
  expect(report).toContain('realtime');
});
it('times out and closes; cancellation produces no failure observation', async () => {
  const api = await client(), close = vi.fn(); vi.useFakeTimers();
  vi.stubGlobal('WebSocket', class { onopen = null; onerror = null; onclose = null; close = close; });
  const pending = api.checkRealtimeConnection(new AbortController().signal);
  await vi.advanceTimersByTimeAsync(5001); expect(await pending).toBe('timeout');
  const { resetSupportSession, supportReport } = await import('../supportDiagnostics'); resetSupportSession();
  const controller = new AbortController(), cancelled = api.checkRealtimeConnection(controller.signal); controller.abort();
  expect(await cancelled).toBe('unavailable'); expect(close).toHaveBeenCalledTimes(2);
  expect(supportReport({ screen: 'scribe', online: true, desktop: false, recoveryReady: false, recoveryError: false }).observations).toEqual([]);
});
it('records only allowlisted failure metadata and ignores a response from the previous account', async () => {
  const api = await client();
  const diagnostics = await import('../supportDiagnostics');
  const report = () => diagnostics.supportReport({ screen: 'scribe', online: true, desktop: false, recoveryReady: false, recoveryError: false });
  let resolve!: (response: Response) => void;
  vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/auth/login')
    ? Promise.resolve(new Response(JSON.stringify({ accessToken: 'NEW', user: { id: 'owner-b', email: 'b@example.invalid' } }), { status: 200 }))
    : new Promise<Response>(done => { resolve = done; })));
  const pending = api.apiPost('/scribe/workspace/save', { note: 'PATIENT-SECRET' });
  await api.api.auth.signInWithPassword({ email: 'b@example.invalid', password: 'private' });
  resolve(new Response(JSON.stringify({ error: 'PATIENT-SECRET' }), { status: 500 })); await pending;
  expect(report().observations).toEqual([]);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'PATIENT-SECRET' }), { status: 503 })));
  await api.apiPost('/scribe/workspace/save', { note: 'PATIENT-SECRET' });
  expect(report().observations[0]).toMatchObject({ operation: 'workspace', outcome: 'http_error', httpStatus: 503 });
  expect(JSON.stringify(report())).not.toContain('PATIENT-SECRET');
});
