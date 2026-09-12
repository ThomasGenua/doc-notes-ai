import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import express from 'express';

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
 * No database needed — but middleware.js imports config.ts transitively, and
 * config.ts throws on a missing JWT_SIGNING_KEY by design so a misconfigured
 * deployment fails on boot rather than on the first request. That makes the
 * import itself environment-sensitive, which is why `limiter` is pulled in
 * dynamically after the placeholders are set rather than at the top of the
 * file.
 *
 * Found by CI: this passed locally, where the real values were exported into
 * the shell, and failed in the one job that runs without a database. The
 * original comment on this file claimed it "runs everywhere", which was exactly
 * the wrong kind of confident.
 */
describe('rate limit responses', () => {
  let api: Server;
  let baseUrl = '';

  let limiter: typeof import('./middleware.js')['limiter'];

  before(async () => {
    // Placeholders only. Nothing here connects to anything: the rate limiter
    // never touches the pool, and pg does not dial on construction.
    process.env.JWT_SIGNING_KEY ??= 'middleware-test-signing-key-long-enough-to-pass';
    process.env.TOTP_ENCRYPTION_KEY ??= Buffer.from('a'.repeat(32)).toString('base64');
    process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
    ({ limiter } = await import('./middleware.js'));

    const app = express();
    app.get('/limited', limiter(2, 60_000), (_req, res) => {
      res.json({ ok: true });
    });

    api = createServer(app);
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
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
