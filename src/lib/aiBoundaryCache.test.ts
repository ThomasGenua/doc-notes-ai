import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The boundary read is a configuration read the consent gate cannot work
 * without, and every visit screen entry used to issue its own copy. A local
 * Playwright trace of one visit entry on 2026-11-28 saw 34 requests against a
 * 30/minute limit; the last four were refused and the AI-processing consent
 * checkbox stayed disabled. These tests pin the shared, cached, retrying read
 * that replaced that pattern.
 *
 * Each test imports a fresh copy of the client, because the cache lives in
 * module state — the same pattern as clientAuth.test.ts. The fetch layer is
 * stubbed, so nothing here reaches a network or a server.
 */

type Responder = (path: string) => Response;

const BOUNDARY = {
  gatewayHost: 'ai.example.invalid',
  residesInCanada: false,
  acknowledged: true,
  defaultGateway: false,
  consentKind: 'cross-border',
  consentNotice: 'Synthetic processing notice',
  consentNoticeVersion: 'v1',
  clinicalFunctionsEnabled: false,
} as const;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

const rateLimited = (retryAfterSeconds: number) =>
  json(429, { error: 'Too many requests.', code: 'rate_limited', retryAfterSeconds }, {
    'Retry-After': String(retryAfterSeconds),
  });

function stubFetch(responder: Responder) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input).replace(/^https?:\/\/[^/]+/, '');
      calls.push(path);
      return responder(path);
    }),
  );
  return calls;
}

async function freshClient() {
  vi.resetModules();
  return import('./api/client');
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the AI boundary read', () => {
  it('issues one request for ten concurrent callers and gives each the same answer', async () => {
    const calls = stubFetch(() => json(200, BOUNDARY));
    const { fetchAiBoundary } = await freshClient();

    const results = await Promise.all(Array.from({ length: 10 }, () => fetchAiBoundary()));

    expect(calls).toEqual(['/ai/boundary']);
    expect(results).toHaveLength(10);
    for (const result of results) {
      expect(result.error).toBeNull();
      expect(result.data).toEqual(BOUNDARY);
    }
  });

  it('serves a second call inside the TTL from the cache without a request', async () => {
    const calls = stubFetch(() => json(200, BOUNDARY));
    const { fetchAiBoundary } = await freshClient();

    await fetchAiBoundary();
    await fetchAiBoundary();
    await fetchAiBoundary();

    expect(calls).toHaveLength(1);
  });

  it('asks again once the sixty-second TTL has elapsed', async () => {
    const calls = stubFetch(() => json(200, BOUNDARY));
    const { fetchAiBoundary } = await freshClient();

    await fetchAiBoundary();
    expect(calls).toHaveLength(1);

    vi.advanceTimersByTime(59_999);
    await fetchAiBoundary();
    expect(calls).toHaveLength(1);

    vi.advanceTimersByTime(1);
    await fetchAiBoundary();
    expect(calls).toHaveLength(2);
  });

  it('waits out a 429 and retries once, using the server\'s retry hint', async () => {
    let attempts = 0;
    const calls = stubFetch(() => (++attempts === 1 ? rateLimited(1) : json(200, BOUNDARY)));
    const { fetchAiBoundary } = await freshClient();

    const pending = fetchAiBoundary();
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(calls).toHaveLength(2);
    expect(result.error).toBeNull();
    expect(result.data).toEqual(BOUNDARY);
  });

  it('does not hold a clinician longer than ten seconds for a retry hint', async () => {
    let attempts = 0;
    const calls = stubFetch(() => (++attempts === 1 ? rateLimited(600) : json(200, BOUNDARY)));
    const { fetchAiBoundary } = await freshClient();

    const pending = fetchAiBoundary();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(calls).toHaveLength(1);
    await vi.runAllTimersAsync();
    await pending;

    expect(calls).toHaveLength(2);
  });

  it('surfaces a second 429 and leaves the cache empty', async () => {
    const calls = stubFetch(() => rateLimited(1));
    const { fetchAiBoundary } = await freshClient();

    const first = fetchAiBoundary();
    await vi.runAllTimersAsync();
    expect((await first).error?.status).toBe(429);
    expect(calls).toHaveLength(2);

    const second = fetchAiBoundary();
    await vi.runAllTimersAsync();
    expect((await second).error?.status).toBe(429);
    expect(calls).toHaveLength(4);
  });

  it('bypasses a fresh cache entry when forced, so a manual retry is real', async () => {
    const calls = stubFetch(() => json(200, BOUNDARY));
    const { fetchAiBoundary } = await freshClient();

    await fetchAiBoundary();
    await fetchAiBoundary();
    expect(calls).toHaveLength(1);

    const forced = await fetchAiBoundary({ force: true });
    expect(calls).toHaveLength(2);
    expect(forced.data).toEqual(BOUNDARY);

    // The forced answer replaced the cached one.
    await fetchAiBoundary();
    expect(calls).toHaveLength(2);
  });
});
