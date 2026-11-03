import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { ProbeStore } from './clinic-check.js';

const content = 'GPTDoc synthetic storage connectivity check. No clinical data.';
const expected = { bytes: Buffer.byteLength(content), checksum: createHash('sha256').update(content).digest('base64'), encrypted: true };
let implementation: typeof import('./clinic-check.js');
before(async () => {
  process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1/unused';
  process.env.JWT_SIGNING_KEY ??= 'synthetic-clinic-check-key-not-production';
  implementation = await import('./clinic-check.js');
});
function fixture(options: { put?: boolean; inspect?: boolean; remove?: boolean; mismatch?: boolean } = {}) {
  const calls: Array<{ operation: string; key: string }> = [];
  const store: ProbeStore = {
    async put(key) { calls.push({ operation: 'put', key }); if (options.put) throw Error('PRIVATE PROVIDER URL AND TOKEN'); },
    async inspect(key) { calls.push({ operation: 'inspect', key }); if (options.inspect) throw Error('PRIVATE'); return { ...expected, bytes: options.mismatch ? 1 : expected.bytes }; },
    async remove(key) { calls.push({ operation: 'remove', key }); if (options.remove) throw Error('PRIVATE'); },
  };
  return { store, calls };
}
describe('synthetic clinic check', () => {
  it('uses an opaque server-owned key, verifies bytes/checksum/encryption and deletes it', async () => {
    const { store, calls } = fixture();
    assert.equal(await implementation.checkStorage(store), 'passed');
    assert.deepEqual(calls.map(c => c.operation), ['put', 'inspect', 'remove']);
    assert.equal(new Set(calls.map(c => c.key)).size, 1);
    assert.ok(calls[0]); assert.match(calls[0].key, /^gptdoc-diagnostics\/[0-9a-f-]{36}\.txt$/);
  });
  it('does not pass on an unverified object or hide cleanup failures; cleans up a lost PUT response', async () => {
    for (const [options, expectedStatus] of [
      [{ put: true }, 'write_failed'], [{ inspect: true }, 'verify_failed'], [{ mismatch: true }, 'verify_failed'], [{ remove: true }, 'cleanup_failed'],
    ] as const) {
      const { store, calls } = fixture(options);
      assert.equal(await implementation.checkStorage(store), expectedStatus);
      assert.equal(calls.at(-1)?.operation, 'remove');
    }
    for (const mismatch of [{ checksum: 'wrong' }, { encrypted: false }]) {
      const { store } = fixture(); store.inspect = async () => ({ ...expected, ...mismatch });
      assert.equal(await implementation.checkStorage(store), 'verify_failed');
    }
  });
  it('requires authentication, rejects caller-controlled data and rate-limits each signed-in actor', async () => {
    const { limiter } = await import('../middleware.js');
    const { store, calls } = fixture();
    const app = express(); app.use(express.json());
    implementation.clinicCheckRoutes(app, (req, res, next) => {
      if (req.headers.authorization !== 'Bearer synthetic') { res.sendStatus(401); return; }
      req.actor = { userId: '00000000-0000-4000-8000-000000000011', email: 'synthetic@example.invalid' }; next();
    }, limiter(3, 60000), () => store);
    const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/scribe/clinic-check`;
    try {
      assert.equal((await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
      assert.equal(calls.length, 0);
      const post = (body: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer synthetic' }, body: JSON.stringify(body) });
      assert.equal((await post({ key: 'patient/path', url: 'https://example.invalid' })).status, 400);
      assert.equal(calls.length, 0);
      const result = await post({}); assert.equal(result.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await result.json(), { schemaVersion: 1, storage: 'passed' });
      await post({}); assert.equal((await post({})).status, 429);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  });
  it('uses fixed bytes and checksum on the wire and deletes the actual S3 version (local fixture)', async () => {
    const requests: { method: string; path: string; body: string; encryption?: string }[] = [];
    const server = createServer(async (req, res) => {
      let body = ''; for await (const chunk of req) body += String(chunk);
      requests.push({ method: req.method!, path: req.url!, body, encryption: req.headers['x-amz-server-side-encryption'] as string });
      if (req.method === 'HEAD') {
        res.setHeader('Content-Length', expected.bytes); res.setHeader('x-amz-checksum-sha256', expected.checksum);
        res.setHeader('x-amz-server-side-encryption', 'AES256'); res.setHeader('x-amz-version-id', 'synthetic-version');
      }
      res.end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const prior = { endpoint: process.env.S3_ENDPOINT, bucket: process.env.S3_BUCKET, key: process.env.AWS_ACCESS_KEY_ID, secret: process.env.AWS_SECRET_ACCESS_KEY };
    process.env.S3_ENDPOINT = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.S3_BUCKET = 'synthetic-clinic-check'; process.env.AWS_ACCESS_KEY_ID = 'synthetic'; process.env.AWS_SECRET_ACCESS_KEY = 'synthetic';
    try {
      assert.equal(await implementation.checkStorage(implementation.probeStore()), 'passed');
      assert.ok(requests[0]); assert.equal(requests[0].body, content); assert.equal(requests[0].encryption, 'AES256');
      assert.equal(requests.at(-1)?.method, 'DELETE');
      assert.equal(new URL(requests.at(-1)!.path, 'http://local').searchParams.get('versionId'), 'synthetic-version');
    } finally {
      for (const [name, value] of Object.entries({ S3_ENDPOINT: prior.endpoint, S3_BUCKET: prior.bucket, AWS_ACCESS_KEY_ID: prior.key, AWS_SECRET_ACCESS_KEY: prior.secret })) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
