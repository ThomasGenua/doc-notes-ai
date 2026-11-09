import { before, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { ProbeStore } from './clinic-check.js';
let implementation: typeof import('./clinic-upload.js');
let constants: typeof import('./clinic-check.js');
before(async () => {
  process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1/unused';
  process.env.JWT_SIGNING_KEY ??= 'synthetic-upload-check-key-not-production';
  implementation = await import('./clinic-upload.js'); constants = await import('./clinic-check.js');
});
it('binds a canonical opaque ticket to its actor, purpose and expiry', () => {
  const now = Date.now(), ticket = implementation.issueUploadTicket('actor-a', now);
  assert.match(implementation.uploadKey(ticket, 'actor-a', now)!, /^gptdoc-diagnostics\/browser\/[a-f0-9-]{36}\.txt$/);
  assert.ok(!ticket.includes('actor-a'));
  for (const value of [ticket + '\n', ticket.slice(0, -3) + 'aaa', '../patient', null, {}, '']) assert.equal(implementation.uploadKey(value, 'actor-a', now), null);
  assert.equal(implementation.uploadKey(ticket, 'actor-b', now), null);
  assert.equal(implementation.uploadKey(ticket, 'actor-a', now + 600_000), null);
  assert.equal(implementation.uploadKey(ticket, 'actor-a', now - 1), null);
});
it('verifies size, checksum and encryption and reports cleanup failure even after a valid upload', async () => {
  const expected = { bytes: constants.CONTENT.length, checksum: constants.CHECKSUM, encrypted: true };
  for (const [override, outcome] of [[{}, 'passed'], [{ bytes: 1 }, 'verify_failed'], [{ checksum: 'private' }, 'verify_failed'], [{ encrypted: false }, 'verify_failed']] as const) {
    let removed = false;
    const store: ProbeStore = { put: async () => { throw Error('must not upload server-side'); },
      inspect: async () => ({ ...expected, ...override }), remove: async () => { removed = true; } };
    assert.equal(await implementation.finishDiagnosticUpload('synthetic-key', store), outcome); assert.equal(removed, true);
  }
  const failed: ProbeStore = { put: async () => {}, inspect: async () => { throw Error('private URL'); }, remove: async () => { throw Error('private URL'); } };
  assert.equal(await implementation.finishDiagnosticUpload('synthetic-key', failed), 'cleanup_failed');
});
it('signs only the fixed payload checksum, length, encryption and short TTL (no provider calls)', async () => {
  const prior = { endpoint: process.env.S3_ENDPOINT, bucket: process.env.S3_BUCKET, key: process.env.AWS_ACCESS_KEY_ID, secret: process.env.AWS_SECRET_ACCESS_KEY };
  process.env.S3_ENDPOINT = 'http://127.0.0.1:9000'; process.env.S3_BUCKET = 'synthetic';
  process.env.AWS_ACCESS_KEY_ID = 'synthetic'; process.env.AWS_SECRET_ACCESS_KEY = 'synthetic';
  try {
    const url = new URL(await implementation.signDiagnosticUpload('gptdoc-diagnostics/browser/synthetic.txt'));
    assert.equal(url.searchParams.get('X-Amz-Expires'), '45');
    assert.equal(url.searchParams.has('x-amz-checksum-sha256'), false);
    for (const header of ['content-length', 'x-amz-checksum-sha256', 'x-amz-server-side-encryption', 'if-none-match']) assert.ok(url.searchParams.get('X-Amz-SignedHeaders')?.split(';').includes(header));
  } finally {
    for (const [name, value] of Object.entries({ S3_ENDPOINT: prior.endpoint, S3_BUCKET: prior.bucket, AWS_ACCESS_KEY_ID: prior.key, AWS_SECRET_ACCESS_KEY: prior.secret })) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
it('authenticates both endpoints, rejects caller data and cross-account cleanup, and separates rate budgets', async () => {
  const { limiter } = await import('../middleware.js');
  let signed = 0, removed = 0;
  const app = express(); app.use(express.json());
  implementation.clinicUploadRoutes(app, (req, res, next) => {
    const actor = req.headers.authorization;
    if (actor !== 'actor-a' && actor !== 'actor-b') { res.sendStatus(401); return; }
    req.actor = { userId: actor, email: 'synthetic@example.invalid' }; next();
  }, limiter(3, 60000), limiter(12, 60000), {
    sign: async key => { signed++; assert.match(key, /^gptdoc-diagnostics\/browser\//); return 'https://synthetic.invalid'; },
    store: () => ({ put: async () => {}, inspect: async () => ({ bytes: constants.CONTENT.length, checksum: constants.CHECKSUM, encrypted: true }), remove: async () => { removed++; } }),
  });
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  const post = (route: string, body: unknown, actor = 'actor-a') => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/scribe/clinic-upload/${route}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json', authorization: actor }, body: JSON.stringify(body) });
  try {
    assert.equal((await post('start', {}, '')).status, 401);
    assert.equal((await post('start', { content: 'PRIVATE', key: 'arbitrary' })).status, 400); assert.equal(signed, 0);
    const start = await post('start', {}); const data = await start.json() as { ticket: string };
    assert.equal(start.headers.get('cache-control'), 'no-store');
    assert.equal((await post('complete', { ticket: data.ticket }, '')).status, 401);
    assert.equal((await post('complete', { ticket: data.ticket }, 'actor-b')).status, 400);
    assert.equal((await post('complete', { ticket: data.ticket, key: 'arbitrary' })).status, 400); assert.equal(removed, 0);
    await post('start', {}); assert.equal((await post('start', {})).status, 429);
    const finish = await post('complete', { ticket: data.ticket });
    assert.deepEqual(await finish.json(), { schemaVersion: 1, storage: 'passed' }); assert.equal(removed, 1);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
