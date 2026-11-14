import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Ported from origin/gptdoc-v1-launch 5d4dfc41 (#292) clientAuth.test.ts: a transient
// refresh failure (429/5xx) must not sign the clinician out.
type Responder = (url: string, init: RequestInit | undefined) => Response;

function stubFetch(responder: Responder) {
  const calls: Array<{ path: string; init: RequestInit | undefined }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ path: url.replace(/^https?:\/\/[^/]+/, ''), init });
      return responder(url, init);
    }),
  );
  return calls;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const refreshed = () => json(200, { accessToken: 'fresh', user: { id: 'u1', email: 'dr@example.ca' } });

async function freshClient() {
  vi.resetModules();
  return import('./client');
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe('refresh resilience', () => {
  it.each([429, 500, 503])('keeps the current session after a transient %s', async status => {
    let nextStatus = 200;
    stubFetch(() => nextStatus === 200 ? refreshed() : json(nextStatus, { error: 'Temporarily unavailable' }));
    const { api, restoreSession } = await freshClient();
    await restoreSession();
    nextStatus = status;
    await restoreSession();
    expect((await api.auth.getSession()).data.session?.access_token).toBe('fresh');
  });
  it('still signs out when the refresh credential is rejected', async () => {
    let reject = false;
    stubFetch(() => reject ? json(401, { error: 'Expired' }) : refreshed());
    const { api, restoreSession } = await freshClient();
    await restoreSession(); reject = true; await restoreSession();
    expect((await api.auth.getSession()).data.session).toBeNull();
  });
  it('shares a refresh exchange between concurrent callers', async () => {
    const calls = stubFetch(() => refreshed());
    const { restoreSession } = await freshClient();
    await Promise.all([restoreSession(), restoreSession(), restoreSession()]);
    expect(calls).toHaveLength(1);
  });
});
