import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import express from 'express';
import pino from 'pino';

const secret = 'SYNTHETIC_PRIVATE_MARA_EXAMPLE';
const valid = { schemaVersion: 1, code: 'render_error', buildRevision: 'a'.repeat(40) };
let register: typeof import('./routes.js')['observabilityRoutes'];
before(async () => {
  process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
  process.env.JWT_SIGNING_KEY ??= 'synthetic-telemetry-test-key-not-production';
  register = (await import('./routes.js')).observabilityRoutes;
});

async function fixture(run: (url: string, logs: string[]) => Promise<void>, failLog = false) {
  const logs: string[] = [];
  const app = express();
  const logger = pino({ base: null }, { write: line => { logs.push(line); } });
  register(app, failLog ? { warn() { throw new Error(secret); } } : logger);
  // A request or parsing error escaping the isolated router is a failure.
  app.use((_req, res) => { logs.push(secret); res.sendStatus(599); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/client-errors`, logs); }
  finally { await new Promise<void>(resolve => server.close(() => resolve())); }
}
const post = (url: string, value: unknown) => fetch(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': secret, Referer: `https://example.invalid/${secret}` },
  body: JSON.stringify(value),
});

describe('isolated client-error ingestion', () => {
  it('logs only fixed categories and validated build identity with no request bindings', async () => {
    await fixture(async (url, logs) => {
      for (const code of ['runtime_error', 'unhandled_rejection', 'render_error', 'manual_error', 'retry_failed']) {
        const response = await post(`${url}?patient=${secret}`, { ...valid, code });
        assert.equal(response.status, 204);
        assert.equal(response.headers.get('cache-control'), 'no-store');
      }
      assert.equal(logs.length, 5);
      const logged = JSON.parse(logs[0]!);
      assert.deepEqual(logged.clientError, { ...valid, code: 'runtime_error' });
      assert.deepEqual(Object.keys(logged).sort(), ['clientError', 'level', 'msg', 'time']);
      assert.ok(!logs.join('').includes(secret));
    });
  });

  it('rejects legacy payloads, extra fields, nested values and unsupported protocol values without logging them', async () => {
    await fixture(async (url, logs) => {
      const invalid = [
        { message: secret, source: 'react', stack: secret, url: secret },
        { ...valid, message: secret }, { ...valid, context: { patient: secret } },
        { ...valid, stack: secret }, { ...valid, url: secret }, { ...valid, userAgent: secret },
        { ...valid, schemaVersion: 2 }, { ...valid, code: secret }, { ...valid, code: { name: secret } },
        { ...valid, buildRevision: secret }, { ...valid, buildRevision: 'a'.repeat(41) },
        { ...valid, buildRevision: 'a'.repeat(40) + '\n' }, null, [], {},
      ];
      for (const body of invalid) {
        const response = await post(url, body);
        assert.equal(response.status, 400);
        assert.ok(!(await response.text()).includes(secret));
      }
      assert.deepEqual(logs, []);
    });
  });

  it('handles malformed/oversized/compressed bodies and wrong methods without a parser or request log leak', async () => {
    await fixture(async (url, logs) => {
      const malformed = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: `{"${secret}` });
      assert.equal(malformed.status, 400);
      assert.deepEqual(await malformed.json(), { error: 'diagnostic_report_rejected' });
      assert.equal((await post(url, { message: secret.repeat(100) })).status, 413);
      const compressed = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }, body: secret });
      assert.equal(compressed.status, 415);
      assert.equal((await fetch(`${url}/other?secret=${secret}`)).status, 405);
      assert.equal((await post(url.toUpperCase().replace('HTTP', 'http'), valid)).status, 204);
      assert.equal(logs.length, 1);
      assert.ok(!logs.join('').includes(secret));
    });
  });

  it('keeps the per-address limit and contains logging failures', async () => {
    await fixture(async (url, logs) => {
      for (let i = 0; i < 20; i++) assert.equal((await post(url, valid)).status, 204);
      const refused = await post(url, valid);
      assert.equal(refused.status, 429);
      assert.ok(Number(refused.headers.get('retry-after')) > 0);
      assert.equal(logs.length, 20);
    });
    await fixture(async (url, logs) => {
      const response = await post(url, valid);
      assert.equal(response.status, 503);
      assert.ok(!(await response.text()).includes(secret));
      assert.deepEqual(logs, []);
    }, true);
  });

  it('keeps actual application request/parser logging outside the boundary, including CORS', async () => {
    // Run the real app and Pino in a child so assertions cover serialized stdout
    // AND stderr, not only a mocked req.log. All requests remain on loopback.
    const script = `
      import { buildApp } from './src/app.ts';
      const app = buildApp();
      const server = app.listen(0, '127.0.0.1');
      await new Promise(r => server.once('listening', r));
      const url = 'http://127.0.0.1:' + server.address().port + '/client-errors';
      const headers = { 'Content-Type': 'application/json', Origin: 'https://clinic.example.invalid',
        'User-Agent': '${secret}', Referer: 'https://example.invalid/${secret}',
        Authorization: 'Bearer ${secret}', Cookie: 'session=${secret}', 'X-Request-Id': '${secret}' };
      try {
        const statuses = [];
        for (const body of [JSON.stringify(${JSON.stringify(valid)}), JSON.stringify({ message: '${secret}' }), '{"${secret}']) {
          const response = await fetch(url + '?patient=${secret}', { method: 'POST', headers, body });
          statuses.push(response.status);
          if (response.headers.get('access-control-allow-origin') !== 'https://clinic.example.invalid') throw Error('CORS failed');
          if (response.headers.get('cache-control') !== 'no-store') throw Error('Cache policy failed');
          if ((await response.text()).includes('${secret}')) throw Error('Response leaked');
        }
        console.log(JSON.stringify({ statuses }));
      } finally { await new Promise(r => server.close(r)); }
    `;
    const { stdout, stderr } = await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: fileURLToPath(new URL('../..', import.meta.url)), timeout: 30_000,
      env: { ...process.env, NODE_ENV: 'test', CORS_ORIGINS: 'https://clinic.example.invalid' },
    });
    assert.ok(!(stdout + stderr).includes(secret));
    const lines = stdout.trim().split('\n').map(line => JSON.parse(line));
    assert.equal(lines.length, 2);
    assert.deepEqual(lines[0].clientError, valid);
    assert.deepEqual(lines[1], { statuses: [204, 400, 400] });
  });
});
