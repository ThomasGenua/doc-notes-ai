import { syntheticDoctorMetadata } from './synthetic-registration.js';
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Two-factor at sign-in, 2FA setup, and password change re-authentication.
 *
 * Ported for the live build from origin/main c59789b8 (#103, 2FA enforced at
 * login) and 88945227 (password change checked on the server; setup refused
 * while 2FA is on). Before these, a password alone gave a full session for an
 * account with 2FA on, `setup` silently replaced a live secret, and
 * PATCH /auth/user changed the password with nothing but a bearer token.
 *
 * Requires a database, gated like the other integration tests.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

const PASSWORD = 'Two-Factor-Login-Test-42';

describe('two-factor at login, setup and password change', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let currentCode: typeof import('./totp.js').currentCode;
  const accounts: string[] = [];

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.LOGIN_REQUESTS_PER_MINUTE = '10000';
    // A throwaway 32-byte key if the run did not supply one.
    process.env.TOTP_ENCRYPTION_KEY ??= (await import('node:crypto')).randomBytes(32).toString('base64');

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
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  beforeEach(async () => {
    await db.withoutActor(async (tx) => {
      await tx.query(
        `DELETE FROM public.login_attempts WHERE created_at > now() - interval '1 hour' AND email LIKE '2fa-%'`,
      );
    });
  });

  const post = (path: string, body: unknown, token?: string) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  const login = (email: string, password = PASSWORD, remember?: boolean) =>
    post('/auth/login', { email, password, ...(remember === undefined ? {} : { remember }) });
  const verify2fa = (pendingToken: string, code: string, remember?: boolean) =>
    post('/auth/login/verify-2fa', { pendingToken, code, ...(remember === undefined ? {} : { remember }) });
  const patchUser = (token: string, body: unknown) =>
    fetch(`${baseUrl}/auth/user`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });

  async function freshAccount(label: string): Promise<{ email: string; userId: string }> {
    const { register } = await import('./registration.js');
    const email = `2fa-${label}-${randomUUID()}@example.test`;
    await register({ email, password: PASSWORD, accountType: 'doctor', userMetadata: syntheticDoctorMetadata(`Two Factor ${label}`) });
    const userId = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `UPDATE public.users SET email_confirmed_at = now() WHERE email = $1 RETURNING id`,
        [email],
      );
      return rows[0]!.id;
    });
    accounts.push(email);
    return { email, userId };
  }

  async function accessToken(email: string): Promise<string> {
    const res = await login(email);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { accessToken?: string };
    assert.ok(body.accessToken, 'expected a session, not a 2FA challenge');
    return body.accessToken;
  }

  /** Lets a later test use the current step again (no actor: the guard is idle). */
  async function forgetLastStep(userId: string) {
    await db.withoutActor((tx) =>
      tx.query(`UPDATE public.profiles SET two_factor_last_step = NULL WHERE user_id = $1`, [userId]),
    );
  }

  /** Turns 2FA on through the real routes, as SecuritySettingsView does. */
  async function enableTwoFactor(email: string, userId: string) {
    const token = await accessToken(email);
    const setup = await post('/auth/2fa', { action: 'setup' }, token);
    assert.equal(setup.status, 200);
    const { secret } = (await setup.json()) as { secret: string };
    assert.match(secret, /^[A-Z2-7]{32}$/, 'new secrets are 160 bits');
    const confirm = await post('/auth/2fa', { action: 'verify-setup', code: currentCode(secret) }, token);
    const confirmText = await confirm.text();
    assert.equal(confirm.status, 200, confirmText);
    const { backupCodes } = JSON.parse(confirmText) as { backupCodes: string[] };
    await forgetLastStep(userId);
    return { secret, backupCodes, token };
  }

  async function pending(email: string): Promise<string> {
    const res = await login(email);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { requiresTwoFactor?: boolean; pendingToken?: string; accessToken?: string };
    assert.equal(body.requiresTwoFactor, true);
    assert.equal(body.accessToken, undefined);
    return body.pendingToken!;
  }

  describe('sign-in', () => {
    it('signs an account with no 2FA in exactly as before', async () => {
      const { email } = await freshAccount('plain');
      const res = await login(email, PASSWORD, true);
      assert.equal(res.status, 200);
      const body = (await res.json()) as { accessToken?: string; requiresTwoFactor?: boolean };
      assert.ok(body.accessToken);
      assert.equal(body.requiresTwoFactor, undefined);
      const cookies = res.headers.getSetCookie().join('\n');
      assert.match(cookies, /gptdoc_rt=/);
      assert.match(cookies, /gptdoc_remember=1/);
    });

    it('withholds a session (and every cookie) from the password alone once 2FA is on', async () => {
      const { email, userId } = await freshAccount('withhold');
      await enableTwoFactor(email, userId);
      const res = await login(email, PASSWORD, true);
      assert.equal(res.status, 200);
      const body = (await res.json()) as { requiresTwoFactor?: boolean; pendingToken?: string; accessToken?: string };
      assert.equal(body.requiresTwoFactor, true);
      assert.ok(body.pendingToken);
      assert.equal(body.accessToken, undefined);
      assert.doesNotMatch(res.headers.getSetCookie().join('\n'), /gptdoc_rt=[^;]/);
    });

    it('refuses a pending token as a bearer token', async () => {
      const { email, userId } = await freshAccount('bearer');
      await enableTwoFactor(email, userId);
      const token = await pending(email);
      const res = await fetch(`${baseUrl}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(res.status, 401);
    });

    it('completes the session on the correct code, keeping "remember me"', async () => {
      const { email, userId } = await freshAccount('complete');
      const { secret } = await enableTwoFactor(email, userId);
      const res = await verify2fa(await pending(email), currentCode(secret), true);
      const text = await res.text();
      assert.equal(res.status, 200, text);
      const body = JSON.parse(text) as { accessToken?: string; user?: { email: string } };
      assert.ok(body.accessToken);
      assert.equal(body.user?.email, email);
      const cookies = res.headers.getSetCookie().join('\n');
      assert.match(cookies, /gptdoc_rt=[^;]+;.*Max-Age=/i);
      assert.match(cookies, /gptdoc_remember=1/);
    });

    it('issues a browser-session cookie when "remember me" was not ticked', async () => {
      const { email, userId } = await freshAccount('noremember');
      const { secret } = await enableTwoFactor(email, userId);
      const res = await verify2fa(await pending(email), currentCode(secret));
      assert.equal(res.status, 200);
      const rt = res.headers.getSetCookie().find((c) => c.startsWith('gptdoc_rt='))!;
      assert.doesNotMatch(rt, /Max-Age/i);
    });

    it('refuses a wrong code, accepts a backup code once', async () => {
      const { email, userId } = await freshAccount('backup');
      const { backupCodes } = await enableTwoFactor(email, userId);
      assert.equal((await verify2fa(await pending(email), '000000')).status, 401);
      assert.equal((await verify2fa(await pending(email), backupCodes[0]!.toLowerCase())).status, 200);
      assert.equal((await verify2fa(await pending(email), backupCodes[0]!)).status, 401);
    });

    it('locks out repeated wrong codes on one account', async () => {
      const { email, userId } = await freshAccount('lockout');
      const { secret } = await enableTwoFactor(email, userId);
      const token = await pending(email);
      for (let i = 0; i < 5; i++) assert.equal((await verify2fa(token, '000000')).status, 401);
      const locked = await verify2fa(token, currentCode(secret));
      assert.equal(locked.status, 429);
      assert.ok(Number(locked.headers.get('Retry-After')) > 0);
    });

    it('refuses an expired or malformed pending token', async () => {
      const res = await verify2fa('not-a-token', '123456');
      assert.equal(res.status, 401);
      assert.equal(((await res.json()) as { code: string }).code, 'invalid_pending_token');
    });
  });

  describe('setup', () => {
    it('refuses setup while 2FA is on and leaves the live secret alone', async () => {
      const { email, userId } = await freshAccount('resetup');
      const { secret, token } = await enableTwoFactor(email, userId);
      const res = await post('/auth/2fa', { action: 'setup' }, token);
      assert.equal(res.status, 409);
      assert.equal(((await res.json()) as { code: string }).code, 'two_factor_already_enabled');
      // The original authenticator still signs in.
      assert.equal((await verify2fa(await pending(email), currentCode(secret))).status, 200);
    });
  });

  describe('password change', () => {
    it('requires the current password', async () => {
      const { email } = await freshAccount('pw-missing');
      const token = await accessToken(email);
      const res = await patchUser(token, { password: 'New-Password-Test-43' });
      assert.equal(res.status, 400);
      assert.equal(((await res.json()) as { code: string }).code, 'current_password_required');
      await accessToken(email); // old password still works
    });

    it('refuses a wrong current password with 403 and keeps the old one', async () => {
      const { email } = await freshAccount('pw-wrong');
      const token = await accessToken(email);
      const res = await patchUser(token, { password: 'New-Password-Test-43', currentPassword: 'nope' });
      assert.equal(res.status, 403);
      assert.equal(((await res.json()) as { code: string }).code, 'invalid_current_password');
      await accessToken(email);
    });

    it('stops asking after five wrong current passwords', async () => {
      const { email } = await freshAccount('pw-lock');
      const token = await accessToken(email);
      for (let i = 0; i < 5; i++) {
        assert.equal((await patchUser(token, { password: 'New-Password-Test-43', currentPassword: 'nope' })).status, 403);
      }
      const res = await patchUser(token, { password: 'New-Password-Test-43', currentPassword: PASSWORD });
      assert.equal(res.status, 429);
      // Not a sign-in lockout: the password still signs in.
      await accessToken(email);
    });

    it('changes the password with the right current password (no 2FA)', async () => {
      const { email } = await freshAccount('pw-ok');
      const token = await accessToken(email);
      const res = await patchUser(token, { password: 'New-Password-Test-43', currentPassword: PASSWORD });
      assert.equal(res.status, 200, await res.text());
      assert.equal((await login(email, 'New-Password-Test-43')).status, 200);
      assert.equal((await login(email, PASSWORD)).status, 401);
    });

    it('still lets profile metadata be saved without a password', async () => {
      const { email } = await freshAccount('pw-meta');
      const token = await accessToken(email);
      const res = await patchUser(token, { data: { full_name: 'Renamed' } });
      assert.equal(res.status, 200, await res.text());
    });

    it('asks for a code when 2FA is on, and accepts the authenticator code', async () => {
      const { email, userId } = await freshAccount('pw-2fa');
      const { secret, token } = await enableTwoFactor(email, userId);
      const noCode = await patchUser(token, { password: 'New-Password-Test-43', currentPassword: PASSWORD });
      assert.equal(noCode.status, 400);
      assert.equal(((await noCode.json()) as { code: string }).code, 'code_required');
      const wrong = await patchUser(token, { password: 'New-Password-Test-43', currentPassword: PASSWORD, code: '000000' });
      assert.equal(wrong.status, 403);
      const ok = await patchUser(token, {
        password: 'New-Password-Test-43', currentPassword: PASSWORD, code: currentCode(secret),
      });
      assert.equal(ok.status, 200, await ok.text());
    });

    it('accepts a backup code for the second factor', async () => {
      const { email, userId } = await freshAccount('pw-backup');
      const { backupCodes, token } = await enableTwoFactor(email, userId);
      const ok = await patchUser(token, {
        password: 'New-Password-Test-43', currentPassword: PASSWORD, code: backupCodes[1]!,
      });
      assert.equal(ok.status, 200, await ok.text());
    });
  });
});
