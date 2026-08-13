import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import express from 'express';
import { limiter } from './middleware.js';

/**
 * What a rate-limited response looks like.
 *
 * Worth its own test because the shape is what the browser depends on to say
 * anything useful. Issue #36's worst symptom was not the refusal — it was that
 * the client could not tell a 429 from any other failure, so it rendered a
 * chart with pieces missing and no error on screen. `Retry-After` and a stable
 * `code` are what make the difference, and both are easy to lose in a refactor
 * that only checks the status.
 *
 * No database, so this runs everywhere.
 */
describe('rate limit responses', () => {
  let api: Server;
  let baseUrl = '';

  before(async () => {
    const app = express();
    app.get('/limited', limiter(2, 60_000), (_req, res) => {
      res.json({ ok: true });
    });

    api = createServer(app);
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    await new Promise<void>((r) => api?.close(() => r()));
  });

  it('allows requests up to the limit, then refuses with 429', async () => {
    assert.equal((await fetch(`${baseUrl}/limited`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/limited`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/limited`)).status, 429);
  });

  it('sets Retry-After, and repeats it in the body', async () => {
    // The header is authoritative, but a browser can only read it when the
    // server exposes it through CORS. The body copy means a client behind a
    // misconfigured deployment can still tell the user how long to wait rather
    // than silently showing them nothing.
    const res = await fetch(`${baseUrl}/limited`);
    assert.equal(res.status, 429);

    const header = Number(res.headers.get('Retry-After'));
    assert.ok(header > 0, 'Retry-After must be present and positive');

    const body = (await res.json()) as { code: string; error: string; retryAfterSeconds: number };
    assert.equal(body.code, 'rate_limited', 'the client matches on this, not on the prose');
    assert.ok(body.retryAfterSeconds > 0);
    assert.ok(body.error.length > 10, 'and a message a person could be shown');
  });

  it('reports the standard RateLimit headers', async () => {
    const res = await fetch(`${baseUrl}/limited`);
    assert.ok(res.headers.get('RateLimit-Limit'), 'RateLimit-Limit');
    assert.ok(res.headers.get('RateLimit-Reset'), 'RateLimit-Reset');
  });
});
