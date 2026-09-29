import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Two-factor authentication, enforced at the point that matters.
 *
 * Before this, `/auth/login` issued a full access token and refresh cookie on
 * password alone, for every account — `two_factor_enabled` was never read.
 * `/auth/2fa`'s `verify` action sits behind `authenticate`, so "verifying" a
 * code was something an already-signed-in session could optionally do to
 * itself; nothing stopped a caller from simply not doing it. The client's own
 * gate (Auth.tsx) checked 2FA status *after* signIn() had already succeeded
 * and a real session existed — a UI screen in front of a door that was never
 * locked.
 *
 * The fix has to be provable, not just described: an account with 2FA
 * enabled must be unable to reach a real session with the password alone, no
 * matter which route or client is asked. These tests exercise the actual HTTP
 * surface — /auth/login, /auth/login/verify-2fa, and an ordinary authenticated
 * route — rather than calling service functions directly, because the
 * property under test is about what a network client can and cannot do.
 *
 * Requires a database, gated like the other integration tests.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

const PASSWORD = 'two-factor-Test-Password-42';

describe('two-factor authentication at login', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let currentCode: typeof import('./totp.js').currentCode;
  const accounts: string[] = [];

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.LOGIN_REQUESTS_PER_MINUTE = '10000';

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    ({ currentCode } = await import('./totp.js'));

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.login_attempts WHERE email = ANY($1)`, [accounts]);
      await tx.query(`DELETE FROM public.users WHERE email = ANY($1)`, [accounts]);
    });
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool.end();
  });

  beforeEach(async () => {
    // Same reasoning as login-limits.test.ts: a suite that produces wrong
    // codes on purpose must not lock itself out between tests. Scoped to this
    // suite's own '2fa-' email prefix — login-limits.test.ts runs the same
    // kind of reset concurrently against the same database, and an unscoped
    // delete here would intermittently wipe its in-progress failure counts
    // (and vice versa), which is exactly the flake this scoping avoids.
    await db.withoutActor(async (tx) => {
      await tx.query(
        `DELETE FROM public.login_attempts
          WHERE created_at > now() - interval '1 hour' AND email LIKE '2fa-%'`,
      );
    });
  });

  const login = (email: string, password: string) =>
    fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

  const verify2fa = (pendingToken: string, code: string) =>
    fetch(`${baseUrl}/auth/login/verify-2fa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pendingToken, code }),
    });

  /** A fresh registered-and-confirmed account, not yet 2FA-enabled. */
  async function freshAccount(label: string): Promise<string> {
    const { register } = await import('./registration.js');
    const email = `2fa-${label}-${randomUUID()}@example.test`;
    await register(email, PASSWORD, { full_name: `Two Factor ${label}` });
    await db.withoutActor(async (tx) => {
      await tx.query(`UPDATE public.users SET email_confirmed_at = now() WHERE email = $1`, [
        email,
      ]);
    });
    accounts.push(email);
    return email;
  }

  /**
   * Turns 2FA on for an account through the real, authenticated route — the
   * same one SecuritySettingsView calls — so the secret this suite verifies
   * against is exactly what a clinician's authenticator app would hold.
   */
  async function enableTwoFactor(email: string): Promise<{ secret: string; backupCodes: string[] }> {
    const signedIn = await login(email, PASSWORD);
    assert.equal(signedIn.status, 200);
    const { accessToken } = (await signedIn.json()) as { accessToken: string };
    const auth = { Authorization: `Bearer ${accessToken}` };

    const setup = await fetch(`${baseUrl}/auth/2fa`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'setup' }),
    });
    assert.equal(setup.status, 200);
    const { secret } = (await setup.json()) as { secret: string };

    const confirm = await fetch(`${baseUrl}/auth/2fa`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      // The step before this one: the code that enrols is spent, so the sign-in
      // that follows uses the current step.
      body: JSON.stringify({ action: 'verify-setup', code: currentCode(secret, -1) }),
    });
    assert.equal(confirm.status, 200);
    const { backupCodes } = (await confirm.json()) as { backupCodes: string[] };

    return { secret, backupCodes };
  }

  it('signs an account with no 2FA in exactly as before', async () => {
    const email = await freshAccount('control');
    const fresh = await login(email, PASSWORD);
    assert.equal(fresh.status, 200);
    const body = (await fresh.json()) as { accessToken?: string; requiresTwoFactor?: boolean };
    assert.equal(body.requiresTwoFactor, undefined);
    assert.ok(body.accessToken);
    assert.ok(fresh.headers.get('set-cookie')?.includes('gptdoc_rt='));
  });

  it('withholds a session from the password alone once 2FA is enabled', async () => {
    const email = await freshAccount('gate');
    await enableTwoFactor(email);

    const res = await login(email, PASSWORD);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { requiresTwoFactor?: boolean; pendingToken?: string; accessToken?: string };

    assert.equal(body.requiresTwoFactor, true);
    assert.ok(body.pendingToken);
    assert.equal(body.accessToken, undefined, 'a working access token was issued on the password alone');
    assert.equal(res.headers.get('set-cookie'), null, 'a refresh cookie was set before the second factor was checked');
  });

  it('refuses a pending token as a bearer token on an ordinary authenticated route', async () => {
    const email = await freshAccount('pending-not-a-session');
    await enableTwoFactor(email);
    const res = await login(email, PASSWORD);
    const { pendingToken } = (await res.json()) as { pendingToken: string };

    // /auth/2fa itself requires authenticate — reused here as "some ordinary
    // protected route", not because 2FA status is special.
    const probe = await fetch(`${baseUrl}/auth/2fa`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pendingToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'status' }),
    });
    assert.equal(probe.status, 401);
  });

  it('completes the session on the correct TOTP code', async () => {
    const email = await freshAccount('correct-code');
    const { secret } = await enableTwoFactor(email);
    const first = await login(email, PASSWORD);
    const { pendingToken } = (await first.json()) as { pendingToken: string };

    const res = await verify2fa(pendingToken, currentCode(secret));
    assert.equal(res.status, 200);
    const body = (await res.json()) as { accessToken: string; user: { id: string } };
    assert.ok(body.accessToken);
    assert.ok(res.headers.get('set-cookie')?.includes('gptdoc_rt='));

    // And the token it issued is real — usable on a protected route.
    const whoami = await fetch(`${baseUrl}/auth/2fa`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${body.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'status' }),
    });
    assert.equal(whoami.status, 200);
  });

  it('refuses a wrong code without issuing anything', async () => {
    const email = await freshAccount('wrong-code');
    await enableTwoFactor(email);
    const first = await login(email, PASSWORD);
    const { pendingToken } = (await first.json()) as { pendingToken: string };

    const res = await verify2fa(pendingToken, '000000');
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('set-cookie'), null);
  });

  it('accepts a backup code and consumes it', async () => {
    const email = await freshAccount('backup-code');
    const { backupCodes } = await enableTwoFactor(email);
    const first = await login(email, PASSWORD);
    const { pendingToken: firstPending } = (await first.json()) as { pendingToken: string };

    const used = await verify2fa(firstPending, backupCodes[0]!);
    assert.equal(used.status, 200);

    // The same code again, from a fresh sign-in, must not still work.
    const second = await login(email, PASSWORD);
    const { pendingToken: secondPending } = (await second.json()) as { pendingToken: string };
    const reused = await verify2fa(secondPending, backupCodes[0]!);
    assert.equal(reused.status, 401);
  });

  it('locks out repeated wrong codes on one account', async () => {
    const email = await freshAccount('lockout');
    const { secret } = await enableTwoFactor(email);

    for (let i = 0; i < 5; i++) {
      const attempt = await login(email, PASSWORD);
      const { pendingToken } = (await attempt.json()) as { pendingToken: string };
      const res = await verify2fa(pendingToken, '000000');
      assert.equal(res.status, 401, `attempt ${i} should be a plain refusal, not yet locked`);
    }

    // The sixth attempt is refused on the lockout, even with the right code —
    // proving the lockout, not the code check, is what answered.
    const locked = await login(email, PASSWORD);
    const { pendingToken } = (await locked.json()) as { pendingToken: string };
    const res = await verify2fa(pendingToken, currentCode(secret));
    assert.equal(res.status, 429);
  });

  it('refuses an expired or malformed pending token', async () => {
    const res = await verify2fa('not-a-real-token', '123456');
    assert.equal(res.status, 401);
  });
});
