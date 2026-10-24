import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import express from 'express';

/**
 * How the error handler logs what reaches it.
 *
 * It logged every error as "unhandled error" at error level, so each refusal
 * the server makes on purpose — a missing token, another physician's patient,
 * an RLS policy saying no, a malformed body — read in the log exactly like a
 * crash. A 5xx is a failure; a 4xx is a decision, and is logged as one.
 *
 * No database: the routes below throw the errors the real ones do. app.js
 * imports config.ts, which refuses to load without these variables, so it is
 * imported after the placeholders are set.
 */
describe('logging what reaches the error handler', () => {
  let api: Server;
  let baseUrl = '';
  const logged: Array<{ level: string; msg: string; fields: Record<string, unknown> }> = [];

  before(async () => {
    process.env.JWT_SIGNING_KEY ??= 'error-handler-test-signing-key-long-enough-to-pass';
    process.env.TOTP_ENCRYPTION_KEY ??= Buffer.from('a'.repeat(32)).toString('base64');
    process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
    const { handleError } = await import('./app.js');

    const record = (level: string) => (fields: Record<string, unknown>, msg: string) =>
      void logged.push({ level, msg, fields });
    const app = express();
    app.use((req, _res, next) => {
      (req as unknown as { log: unknown }).log = { info: record('info'), warn: record('warn'), error: record('error') };
      next();
    });
    app.use(express.json());
    app.get('/forbidden', () => {
      throw Object.assign(new Error('That patient is not yours'), { status: 403 });
    });
    app.get('/rls', () => {
      throw Object.assign(new Error('new row violates row-level security policy for table "patients"'), {
        code: '42501',
      });
    });
    app.post('/json', (_req, res) => void res.json({ ok: true }));
    app.get('/broken', () => {
      throw new Error('connection terminated unexpectedly');
    });
    app.use(handleError);

    api = createServer(app);
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
  });

  const request = async (path: string, init?: RequestInit) => {
    logged.length = 0;
    const res = await fetch(`${baseUrl}${path}`, init);
    return { status: res.status, body: (await res.json()) as Record<string, unknown>, logged: [...logged] };
  };

  it('logs a refusal by the application as a refusal', async () => {
    const { status, body, logged } = await request('/forbidden');
    assert.equal(status, 403);
    assert.equal(body.error, 'That patient is not yours');
    assert.deepEqual(
      logged.map((l) => [l.level, l.msg, l.fields.status]),
      [['info', 'request refused', 403]],
    );
  });

  it('logs a refusal by a row-level security policy as a refusal', async () => {
    const { status, body, logged } = await request('/rls');
    assert.equal(status, 403);
    assert.deepEqual(body, { error: 'You are not permitted to perform this action', code: '42501' });
    assert.deepEqual(
      logged.map((l) => [l.level, l.msg]),
      [['info', 'request refused']],
    );
  });

  it('logs a malformed body as a refusal', async () => {
    const { status, logged } = await request('/json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"not json',
    });
    assert.equal(status, 400);
    assert.deepEqual(
      logged.map((l) => [l.level, l.msg]),
      [['info', 'request refused']],
    );
  });

  it('logs a failure as an error, and tells the client nothing about it', async () => {
    const { status, body, logged } = await request('/broken');
    assert.equal(status, 500);
    assert.deepEqual(body, { error: 'Internal server error' });
    assert.deepEqual(
      logged.map((l) => [l.level, l.msg]),
      [['error', 'unhandled error']],
    );
    assert.equal((logged[0]?.fields.err as Error | undefined)?.message, 'connection terminated unexpectedly');
  });
});
