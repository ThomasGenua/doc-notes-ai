import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Agreement } from '../../billing/visit-review.js';

// clinic-operations.js reads the server config at import time. These two tests
// only exercise pure helpers (recentJob, checkSandbox), so give the config
// schema the two keys it requires; the API server job sets no env.
process.env.DATABASE_URL ??= 'postgres://test:test@127.0.0.1:5432/test';
process.env.JWT_SIGNING_KEY ??= 'test-signing-key-that-is-long-enough';

test('only successful, current backup and restore attempts pass', async () => {
  const { recentJob } = await import('./clinic-operations.js');
  const day = 86400000,
    now = day * 60;
  const success = { finished_at: new Date(now - day), skipped: false, outcome: 'success' };
  assert.ok(recentJob('backup', success, now));
  assert.ok(!recentJob('backup', success, now + 1));
  assert.ok(recentJob('restore-drill', success, now + day * 29));
  assert.ok(!recentJob('restore-drill', success, now + day * 29 + 1));
  for (const row of [
    undefined,
    { ...success, skipped: true },
    { ...success, outcome: 'error' },
    { ...success, finished_at: null },
    { ...success, finished_at: new Date(now + 1) },
  ])
    assert.ok(!recentJob('backup', row, now));
});

test('the optional health probe sends an empty HEAD only to the approved sandbox origin', async (t) => {
  const { checkSandbox } = await import('./clinic-operations.js');
  const previous = process.env.HYPE_SANDBOX_HEALTH_URL;
  t.after(() => {
    if (previous === undefined) delete process.env.HYPE_SANDBOX_HEALTH_URL;
    else process.env.HYPE_SANDBOX_HEALTH_URL = previous;
  });
  const contract = {
    endpoint: 'https://sandbox.invalid/submit',
    statusEndpoint: 'https://sandbox.invalid/status',
  } as Agreement;
  const calls: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    calls.push(url.href);
    assert.equal(init.method, 'HEAD');
    assert.equal(init.body, undefined);
    assert.equal(init.headers, undefined);
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    return new Response(null, { status: calls.length === 1 ? 204 : 503 });
  });
  for (const url of [
    '',
    contract.endpoint!,
    contract.statusEndpoint!,
    'http://sandbox.invalid/ping',
    'https://elsewhere.invalid/ping',
    'https://sandbox.invalid/ping?t=secret',
    'https://u:p@sandbox.invalid/ping',
  ]) {
    process.env.HYPE_SANDBOX_HEALTH_URL = url;
    assert.equal(await checkSandbox(contract), 'unconfigured');
  }
  process.env.HYPE_SANDBOX_HEALTH_URL = 'https://sandbox.invalid/ping';
  assert.equal(await checkSandbox(), 'unconfigured');
  assert.deepEqual(calls, []);
  assert.equal(await checkSandbox(contract), 'reachable');
  assert.equal(await checkSandbox(contract), 'failed');
  assert.equal(calls.length, 2);
});
