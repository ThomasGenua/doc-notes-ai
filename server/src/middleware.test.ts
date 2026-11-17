import { after, before, describe, it, mock } from 'node:test';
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

/**
 * Whose budget a request spends.
 *
 * Keyed by address alone, a clinic's workstations — one public IP between
 * them — shared one budget, and a busy morning refused every clinician there
 * at once. Signed-in requests now spend their clinician's budget; the rest,
 * and an overall ceiling, stay per address. `trust proxy` lets the test choose
 * the address through X-Forwarded-For.
 */
describe('whose budget a request spends', () => {
  let api: Server;
  let baseUrl = '';
  let token: (who: string) => Promise<string>;

  before(async () => {
    process.env.JWT_SIGNING_KEY ??= 'middleware-test-signing-key-long-enough-to-pass';
    process.env.TOTP_ENCRYPTION_KEY ??= Buffer.from('a'.repeat(32)).toString('base64');
    process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
    const { authenticate, limiter, globalLimiters } = await import('./middleware.js');
    const { issueAccessToken } = await import('./auth/tokens.js');
    // authenticate reads the account on every request, so a suspension takes
    // effect at once. These clinicians exist only as tokens: answer that read
    // with an active account instead of dialling a database.
    const { adminPool } = await import('./db.js');
    mock.method(adminPool, 'query', (async () => ({
      rows: [{ is_active: true, platform_role: 'doctor', professional_verification_status: 'verified', professional_verification_deadline: new Date() }],
    })) as unknown as typeof adminPool.query);
    token = (who) => issueAccessToken({ userId: who, email: `${who}@test.local` });

    const ok = (_req: express.Request, res: express.Response) => void res.json({ ok: true });
    const app = express();
    app.set('trust proxy', 1);
    app.get('/signed-in', authenticate, limiter(2, 60_000), ok);
    app.get('/public', limiter(2, 60_000), ok);
    const everything = express.Router();
    everything.use(...globalLimiters(2, 60_000));
    everything.get('/', ok);
    app.use('/global', everything);

    api = createServer(app);
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    mock.restoreAll();
    if (api) await new Promise<void>((r) => api.close(() => r()));
  });

  // A fresh identity per test, so one test's spending never limits another's.
  let run = 0;
  const ids = () => {
    run += 1;
    return { a: `clinician-a-${run}`, b: `clinician-b-${run}`, ip: (n: number) => `10.${run}.0.${n}` };
  };
  const get = async (path: string, from: string, bearer?: string) =>
    (
      await fetch(`${baseUrl}${path}`, {
        headers: { 'X-Forwarded-For': from, ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
      })
    ).status;

  it('gives two clinicians behind one address a budget each', async () => {
    const { a, b, ip } = ids();
    const [ta, tb] = [await token(a), await token(b)];
    assert.equal(await get('/signed-in', ip(1), ta), 200);
    assert.equal(await get('/signed-in', ip(1), ta), 200);
    assert.equal(await get('/signed-in', ip(1), ta), 429);
    assert.equal(await get('/signed-in', ip(1), tb), 200, 'the second clinician was refused on the first one\'s spending');
  });

  it('follows the clinician, not the address', async () => {
    const { a, ip } = ids();
    const ta = await token(a);
    assert.equal(await get('/signed-in', ip(1), ta), 200);
    assert.equal(await get('/signed-in', ip(1), ta), 200);
    assert.equal(await get('/signed-in', ip(2), ta), 429, 'a new address reset a clinician\'s budget');
  });

  it('keeps requests with no clinician per address', async () => {
    const { ip } = ids();
    assert.equal(await get('/public', ip(1)), 200);
    assert.equal(await get('/public', ip(1)), 200);
    assert.equal(await get('/public', ip(1)), 429);
    assert.equal(await get('/public', ip(2)), 200);
  });

  it('globally, counts signed-in clinicians behind one address separately', async () => {
    const { a, b, ip } = ids();
    const [ta, tb] = [await token(a), await token(b)];
    assert.equal(await get('/global', ip(1), ta), 200);
    assert.equal(await get('/global', ip(1), ta), 200);
    assert.equal(await get('/global', ip(1), tb), 200);
    assert.equal(await get('/global', ip(1), tb), 200);
    assert.equal(await get('/global', ip(1), ta), 429);
  });

  it('globally, counts a token that does not verify against its address', async () => {
    const { ip } = ids();
    assert.equal(await get('/global', ip(1), 'forged.token.one'), 200);
    assert.equal(await get('/global', ip(1), 'forged.token.two'), 200);
    assert.equal(await get('/global', ip(1), 'forged.token.three'), 429, 'a forged token opened a fresh budget');
  });

  it('globally, caps one address however many accounts sign in from it', async () => {
    const { ip } = ids();
    // Per clinician 2, so the address ceiling is 20: ten accounts use it up.
    for (let n = 0; n < 10; n++) {
      const t = await token(`many-${run}-${n}`);
      assert.equal(await get('/global', ip(1), t), 200);
      assert.equal(await get('/global', ip(1), t), 200);
    }
    assert.equal(await get('/global', ip(1), await token(`many-${run}-extra`)), 429);
  });
});

/**
 * The anonymous account routes: per account or token, with a looser address
 * ceiling. Issue #36 — one clinic connection used to share five an hour.
 */
describe('limits keyed on an identifier', () => {
  let api: Server;
  let baseUrl = '';

  before(async () => {
    process.env.JWT_SIGNING_KEY ??= 'middleware-test-signing-key-long-enough-to-pass';
    process.env.TOTP_ENCRYPTION_KEY ??= Buffer.from('a'.repeat(32)).toString('base64');
    process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
    const { identifierLimiters } = await import('./middleware.js');

    const ok = (_req: express.Request, res: express.Response) => void res.json({ ok: true });
    const identify = (req: express.Request) =>
      typeof req.body?.email === 'string' ? req.body.email.toLowerCase() : null;
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.post('/by-account', ...identifierLimiters({ perIdentifier: 2, perAddress: 5, windowMs: 60_000, identify }), ok);
    app.post(
      '/by-account-and-address',
      ...identifierLimiters({ perIdentifier: 2, perAddress: 5, windowMs: 60_000, identify, withAddress: true }),
      ok,
    );

    api = createServer(app);
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
  });

  let run = 0;
  const ids = () => {
    run += 1;
    return { email: (n: number) => `clinician-${run}-${n}@clinic.test`, ip: (n: number) => `10.${run}.1.${n}` };
  };
  const post = async (path: string, from: string, body: unknown) =>
    (
      await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': from },
        body: JSON.stringify(body),
      })
    ).status;

  it('gives each clinician behind one address their own allowance', async () => {
    const { email, ip } = ids();
    for (let n = 0; n < 5; n++) {
      assert.equal(await post('/by-account', ip(1), { email: email(n) }), 200, `clinician ${n} refused on colleagues' spending`);
    }
  });

  it('refuses one account past its own limit, however its address is spelled', async () => {
    const { email, ip } = ids();
    assert.equal(await post('/by-account', ip(1), { email: email(0) }), 200);
    assert.equal(await post('/by-account', ip(1), { email: email(0).toUpperCase() }), 200);
    assert.equal(await post('/by-account', ip(1), { email: email(0) }), 429);
  });

  it('without the address in the key, follows the account to a new address', async () => {
    // A mail-sending route protects the recipient's inbox wherever the
    // requests come from.
    const { email, ip } = ids();
    assert.equal(await post('/by-account', ip(1), { email: email(0) }), 200);
    assert.equal(await post('/by-account', ip(2), { email: email(0) }), 200);
    assert.equal(await post('/by-account', ip(3), { email: email(0) }), 429);
  });

  it('with the address in the key, one address cannot refuse an account everywhere', async () => {
    const { email, ip } = ids();
    assert.equal(await post('/by-account-and-address', ip(1), { email: email(0) }), 200);
    assert.equal(await post('/by-account-and-address', ip(1), { email: email(0) }), 200);
    assert.equal(await post('/by-account-and-address', ip(1), { email: email(0) }), 429);
    assert.equal(await post('/by-account-and-address', ip(2), { email: email(0) }), 200);
  });

  it('still caps one address spraying across many accounts', async () => {
    const { email, ip } = ids();
    for (let n = 0; n < 5; n++) assert.equal(await post('/by-account', ip(1), { email: email(n) }), 200);
    assert.equal(await post('/by-account', ip(1), { email: email(99) }), 429);
    assert.equal(await post('/by-account', ip(2), { email: email(98) }), 200);
  });

  it('counts a body with no identifier against its address, under the tight limit', async () => {
    const { ip } = ids();
    assert.equal(await post('/by-account', ip(1), {}), 200);
    assert.equal(await post('/by-account', ip(1), {}), 200);
    assert.equal(await post('/by-account', ip(1), {}), 429, 'omitting the field bought a fresh budget');
  });
});
