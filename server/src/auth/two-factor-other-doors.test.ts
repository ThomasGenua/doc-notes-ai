import { after, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * The other two doors into a session.
 *
 * two-factor-login.test.ts covers /auth/login. It was the only path that
 * checked `two_factor_enabled` — createSessionFor(), which backs BOTH the
 * OAuth callback and magic-link consume, issued a session unconditionally. So
 * a clinician who enrolled in TOTP was protected at the password door and not
 * at the other two: signing in with Google, or clicking a magic link, produced
 * a full session with no second factor. Enrolling in 2FA gave an assurance the
 * product did not actually honour.
 *
 * These test the decision at createSessionFor itself — which is what both
 * paths share — plus the magic-link route end to end, plus the cookie the
 * OAuth callback uses to carry the pending token through a redirect.
 *
 * The OAuth callback is not driven end to end here: it requires a real Google
 * token exchange. Its branch is the same `outcome.requiresTwoFactor` on the
 * same shared function, and the cookie half of it is covered below.
 *
 * Requires a database, gated like the other integration tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

const PASSWORD = 'other-doors-Test-Password-42';

describe('two-factor at the OAuth and magic-link doors', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let service: typeof import('./service.js');
  let tokens: typeof import('./tokens.js');
  let currentCode: typeof import('./totp.js').currentCode;
  const accounts: string[] = [];

  before(async () => {
    // Both sides run in this process. Freeze Date so a previous-step enrolment
    // cannot become two steps old while its HTTP request crosses a boundary.
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.LOGIN_REQUESTS_PER_MINUTE = '10000';

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    service = await import('./service.js');
    tokens = await import('./tokens.js');
    ({ currentCode } = await import('./totp.js'));

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    mock.timers.reset();
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.login_attempts WHERE email = ANY($1)`, [accounts]);
      await tx.query(`DELETE FROM public.users WHERE email = ANY($1)`, [accounts]);
    });
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool.end();
  });

  beforeEach(async () => {
    // Scoped to this suite's own prefix, so it cannot wipe a concurrently
    // running suite's in-progress lockout counts.
    await db.withoutActor(async (tx) => {
      await tx.query(
        `DELETE FROM public.login_attempts
          WHERE created_at > now() - interval '1 hour' AND email LIKE 'doors-%'`,
      );
    });
  });

  /** A registered, confirmed account. */
  async function freshAccount(label: string): Promise<{ email: string; id: string }> {
    const { register } = await import('./registration.js');
    const email = `doors-${label}-${randomUUID()}@example.test`;
    await register(email, PASSWORD, { full_name: `Doors ${label}` });
    const id = await db.withoutActor(async (tx) => {
      await tx.query(`UPDATE public.users SET email_confirmed_at = now() WHERE email = $1`, [email]);
      const { rows } = await tx.query<{ id: string }>(
        `SELECT id FROM public.users WHERE email = $1`,
        [email],
      );
      return rows[0]!.id;
    });
    accounts.push(email);
    return { email, id };
  }

  /** Turns 2FA on through the real authenticated route, as the UI does. */
  async function enableTwoFactor(email: string): Promise<string> {
    const signedIn = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    const { accessToken } = (await signedIn.json()) as { accessToken: string };
    const auth = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };

    const setup = await fetch(`${baseUrl}/auth/2fa`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ action: 'setup' }),
    });
    const { secret } = (await setup.json()) as { secret: string };
    assert.equal(setup.status, 200);
    assert.equal(typeof secret, 'string');

    const enrolled = await fetch(`${baseUrl}/auth/2fa`, {
      method: 'POST',
      headers: auth,
      // The step before this one: the code that enrols is spent, so the sign-in
      // that follows uses the current step.
      body: JSON.stringify({ action: 'verify-setup', code: currentCode(secret, -1) }),
    });
    assert.equal(enrolled.status, 200, '2FA enrolment must succeed before testing a second-factor door');
    return secret;
  }

  /** A usable magic-link token for `userId`, minted the way the mailer does. */
  async function magicLinkToken(userId: string): Promise<string> {
    const { token, hash } = tokens.generateOneTimeToken();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.one_time_tokens (user_id, purpose, token_hash, expires_at)
         VALUES ($1, 'magic_link', $2, now() + interval '15 minutes')`,
        [userId, hash],
      );
    });
    return token;
  }

  const consumeMagicLink = (token: string) =>
    fetch(`${baseUrl}/auth/magic-link/consume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });

  it('createSessionFor withholds a session when the account has 2FA enabled', async () => {
    // The shared decision behind BOTH doors. Before the fix this returned a
    // session and neither caller had anything to branch on.
    const { email, id } = await freshAccount('shared');
    await enableTwoFactor(email);

    const outcome = await service.createSessionFor(id, { ip: '127.0.0.1' });

    assert.equal(outcome.requiresTwoFactor, true);
    if (outcome.requiresTwoFactor) assert.ok(outcome.pendingToken);
  });

  it('createSessionFor still returns a session when 2FA is off', async () => {
    const { id } = await freshAccount('shared-no-2fa');
    const outcome = await service.createSessionFor(id, { ip: '127.0.0.1' });

    assert.equal(outcome.requiresTwoFactor, false);
    if (!outcome.requiresTwoFactor) assert.ok(outcome.session.accessToken);
  });

  it('a magic link does not sign a 2FA account straight in', async () => {
    const { email, id } = await freshAccount('magic-2fa');
    await enableTwoFactor(email);

    const res = await consumeMagicLink(await magicLinkToken(id));
    assert.equal(res.status, 200);
    const body = (await res.json()) as { requiresTwoFactor?: boolean; pendingToken?: string; accessToken?: string };

    assert.equal(body.requiresTwoFactor, true);
    assert.ok(body.pendingToken);
    assert.equal(body.accessToken, undefined, 'a magic link handed out a session past the second factor');
    assert.equal(res.headers.get('set-cookie'), null, 'a refresh cookie was set before the code was checked');
  });

  it('a magic link still works normally without 2FA', async () => {
    const { id } = await freshAccount('magic-plain');

    const res = await consumeMagicLink(await magicLinkToken(id));
    assert.equal(res.status, 200);
    const body = (await res.json()) as { accessToken?: string; requiresTwoFactor?: boolean };

    assert.equal(body.requiresTwoFactor, undefined);
    assert.ok(body.accessToken);
    assert.ok(res.headers.get('set-cookie')?.includes('gptdoc_rt='));
  });

  it('completes a magic-link sign-in with the code', async () => {
    const { email, id } = await freshAccount('magic-complete');
    const secret = await enableTwoFactor(email);

    const first = await consumeMagicLink(await magicLinkToken(id));
    const { pendingToken } = (await first.json()) as { pendingToken: string };

    const res = await fetch(`${baseUrl}/auth/login/verify-2fa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pendingToken, code: currentCode(secret) }),
    });
    assert.equal(res.status, 200);
    assert.ok(((await res.json()) as { accessToken: string }).accessToken);
  });

  it('accepts the pending token from the cookie the OAuth callback sets', async () => {
    // The OAuth callback is a redirect and cannot hand the token to the
    // client, so it leaves it in gptdoc_2fa_pending. Same route, no body token.
    const { email, id } = await freshAccount('cookie');
    const secret = await enableTwoFactor(email);

    const outcome = await service.createSessionFor(id, { ip: '127.0.0.1' });
    assert.equal(outcome.requiresTwoFactor, true);
    if (!outcome.requiresTwoFactor) return;

    const res = await fetch(`${baseUrl}/auth/login/verify-2fa`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `gptdoc_2fa_pending=${outcome.pendingToken}`,
      },
      body: JSON.stringify({ code: currentCode(secret) }),
    });

    assert.equal(res.status, 200);
    assert.ok(((await res.json()) as { accessToken: string }).accessToken);
    assert.ok(
      res.headers.get('set-cookie')?.includes('gptdoc_rt='),
      'the completed sign-in must still set the refresh cookie',
    );
  });

  it('refuses a code with neither a body token nor a cookie', async () => {
    const res = await fetch(`${baseUrl}/auth/login/verify-2fa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: '123456' }),
    });
    assert.equal(res.status, 400);
  });
});
