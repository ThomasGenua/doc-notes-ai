import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * What a signed-in clinician can change about their own account, and what it
 * takes to change it.
 *
 * PATCH /auth/user changed the password with a bearer token and nothing else:
 * the security screen "checked" the old password by signing in from the
 * browser, and the profile screen had a second password form with no
 * current-password field at all. Two-factor could not be turned off or have
 * its backup codes replaced with a backup code — the one thing a clinician who
 * lost their phone still has — and enrolling again while enrolled silently
 * replaced the live secret. The sign-in history read a table the server never
 * wrote.
 *
 * These drive the real routes and then read the database, because the claims
 * that matter are about what was stored: whether the password hash moved,
 * whether the other devices' refresh tokens died, whether the secret survived.
 *
 * Rows seeded into login_attempts are either older than an hour or carry no
 * address, so login-limits.test.ts — which clears recent failures from
 * 127.0.0.1 before each of its tests, concurrently with this file — cannot
 * remove them from under an assertion here.
 *
 * Requires a database, gated like the other integration tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

const PASSWORD = 'Account-Security-Test-42';
const NEW_PASSWORD = 'Changed-Security-Test-43';
const SECRET = 'JBSWY3DPEHPK3PXP';

describe('account security routes', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let service: typeof import('./service.js');
  let password: typeof import('./password.js');
  let totp: typeof import('./totp.js');
  let secretBox: typeof import('./secretBox.js');
  const emails: string[] = [];

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.LOGIN_REQUESTS_PER_MINUTE = '10000';

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    service = await import('./service.js');
    password = await import('./password.js');
    totp = await import('./totp.js');
    secretBox = await import('./secretBox.js');

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.login_attempts WHERE email = ANY($1)`, [emails]);
      await tx.query(`DELETE FROM public.users WHERE email = ANY($1)`, [emails]);
    });
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  interface Account {
    userId: string;
    email: string;
    token: string;
  }

  /** A confirmed account, inserted directly so no sign-in is needed to get a token. */
  async function account(
    opts: { password?: boolean; twoFactor?: boolean; backupCodes?: string[]; createdDaysAgo?: number } = {},
  ): Promise<Account> {
    const userId = randomUUID();
    const email = `acctsec-${userId}@example.test`;
    emails.push(email);
    const encrypted = opts.password === false ? null : await password.hashPassword(PASSWORD);

    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, encrypted_password, email_confirmed_at, created_at)
         VALUES ($1, $2, $3, now(), now() - make_interval(days => $4::int))`,
        [userId, email, encrypted, opts.createdDaysAgo ?? 0],
      );
      await tx.query(
        `INSERT INTO public.profiles (user_id, full_name, two_factor_enabled, two_factor_secret, backup_codes)
         VALUES ($1, 'Account Security', $2, $3, $4)`,
        [
          userId,
          Boolean(opts.twoFactor),
          opts.twoFactor ? secretBox.encryptSecret(SECRET) : null,
          opts.backupCodes ?? null,
        ],
      );
    });

    const { issueAccessToken } = await import('./tokens.js');
    return { userId, email, token: await issueAccessToken({ userId, email }) };
  }

  const patchUser = (acct: Account, body: Record<string, unknown>) =>
    fetch(`${baseUrl}/auth/user`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${acct.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  const twoFactor = (acct: Account, body: Record<string, unknown>) =>
    fetch(`${baseUrl}/auth/2fa`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${acct.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  async function storedHash(userId: string): Promise<string | null> {
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ encrypted_password: string | null }>(
        `SELECT encrypted_password FROM public.users WHERE id = $1`,
        [userId],
      );
      return rows[0]?.encrypted_password ?? null;
    });
  }

  async function passwordIs(userId: string, candidate: string): Promise<boolean> {
    return password.verifyPassword(candidate, await storedHash(userId));
  }

  async function profile(userId: string) {
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{
        two_factor_enabled: boolean | null;
        two_factor_secret: string | null;
        backup_codes: string[] | null;
        country: string | null;
      }>(
        `SELECT two_factor_enabled, two_factor_secret, backup_codes, country
           FROM public.profiles WHERE user_id = $1`,
        [userId],
      );
      return rows[0]!;
    });
  }

  /** A refresh token for "another device", minted the way a sign-in does. */
  async function otherDevice(userId: string): Promise<string> {
    return db.withoutActor((tx) => service.mintRefreshToken(tx, userId, randomUUID(), {}));
  }

  async function refreshTokenRevoked(token: string): Promise<boolean> {
    const { hashRefreshToken } = await import('./tokens.js');
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ revoked_at: Date | null }>(
        `SELECT revoked_at FROM public.refresh_tokens WHERE token_hash = $1`,
        [hashRefreshToken(token)],
      );
      return Boolean(rows[0]?.revoked_at);
    });
  }

  /** What a signed-in request with this token is answered. */
  const me = async (token: string) =>
    (await fetch(`${baseUrl}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).status;

  /** Waits for the account's earlier access tokens to be ended; a password change does that once it has answered. */
  async function endedFor(userId: string): Promise<void> {
    for (let i = 0; i < 100; i++) {
      const { rows } = await db.adminPool.query<{ sessions_ended_at: Date | null }>(
        `SELECT sessions_ended_at FROM public.users WHERE id = $1`,
        [userId],
      );
      if (rows[0]?.sessions_ended_at) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail('the earlier access tokens were never ended');
  }

  describe('ending access on the other devices', () => {
    // The refresh token on a lost laptop was revoked and its access token was
    // not, so it went on reading charts for up to fifteen minutes.
    it('refuses a token issued before "sign out everywhere", at once', async () => {
      const lost = await account();
      // Tokens carry their time of issue to the second.
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      const { issueAccessToken } = await import('./tokens.js');
      const here = await issueAccessToken({ userId: lost.userId, email: lost.email });
      assert.equal(await me(lost.token), 200);

      const res = await fetch(`${baseUrl}/auth/logout-all`, { method: 'POST', headers: { Authorization: `Bearer ${here}` } });
      assert.equal(res.status, 204);
      assert.equal(await me(lost.token), 401);
      assert.equal(await me(await issueAccessToken({ userId: lost.userId, email: lost.email })), 200, 'signing in again must work');
    });

    it('refuses the other devices after a password change', async () => {
      const acct = await account();
      const elsewhere = acct.token;
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      const res = await patchUser(acct, { password: NEW_PASSWORD, currentPassword: PASSWORD });
      assert.equal(res.status, 200);
      const { accessToken } = (await res.json()) as { accessToken: string };
      await endedFor(acct.userId);
      assert.equal(await me(elsewhere), 401);
      assert.equal(await me(accessToken), 200);
    });
  });

  describe('changing the password', () => {
    it('refuses a change that does not give the current password', async () => {
      // The request that used to work: a valid token and a new password.
      const acct = await account();
      const res = await patchUser(acct, { password: NEW_PASSWORD });

      assert.equal(res.status, 400);
      assert.equal(((await res.json()) as { code?: string }).code, 'current_password_required');
      assert.ok(await passwordIs(acct.userId, PASSWORD), 'the password changed anyway');
    });

    it('refuses a wrong current password with a 403, never a 401', async () => {
      // A 401 is what the client answers by refreshing its token and sending
      // the same wrong password again, which made every typo count twice.
      const acct = await account();
      const res = await patchUser(acct, { password: NEW_PASSWORD, currentPassword: 'not-it' });

      assert.equal(res.status, 403);
      assert.equal(((await res.json()) as { code?: string }).code, 'invalid_current_password');
      assert.ok(await passwordIs(acct.userId, PASSWORD));
    });

    it('changes it, ends every other session, and keeps this device signed in', async () => {
      const acct = await account();
      const elsewhere = await otherDevice(acct.userId);

      const res = await patchUser(acct, { password: NEW_PASSWORD, currentPassword: PASSWORD });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { accessToken?: string };
      assert.ok(body.accessToken, 'no fresh access token for this device');

      assert.ok(await passwordIs(acct.userId, NEW_PASSWORD));
      assert.ok(await refreshTokenRevoked(elsewhere), 'another device kept its session');

      // The cookie handed back is a live session, not one the revocation
      // above has already killed — the clinician is not signed out here when
      // the access token lapses in a few minutes.
      const cookie = res.headers.get('set-cookie')?.split(';')[0];
      assert.ok(cookie?.startsWith('gptdoc_rt='), 'no refresh cookie for this device');
      const refreshed = await fetch(`${baseUrl}/auth/refresh`, {
        method: 'POST',
        headers: { Cookie: cookie! },
      });
      assert.equal(refreshed.status, 200);

      // Nor is the token handed back one of those the change has just ended,
      // whatever part of a second it was issued in.
      await endedFor(acct.userId);
      assert.equal(await me(body.accessToken), 200);
    });

    it('does not count a wrong current password toward the sign-in lockout, and stops asking after five', async () => {
      // Counted per clinician and separately from sign-in: a typo on this
      // screen must never become a step toward locking the clinician out of
      // signing in — nor a way for a token holder to do that on purpose.
      const acct = await account();
      for (let i = 0; i < 5; i++) {
        assert.equal((await patchUser(acct, { password: NEW_PASSWORD, currentPassword: 'wrong' })).status, 403);
      }

      const refused = await patchUser(acct, { password: NEW_PASSWORD, currentPassword: PASSWORD });
      assert.equal(refused.status, 429, 'the right password on the sixth try was let through');
      const body = (await refused.json()) as { code?: string; retryAfterSeconds?: number };
      assert.equal(body.code, 'too_many_attempts');
      assert.ok((body.retryAfterSeconds ?? 0) > 0);
      assert.ok(await passwordIs(acct.userId, PASSWORD));

      const signIn = await service.login(acct.email, PASSWORD, {});
      assert.equal(signIn.requiresTwoFactor, false, 'sign-in was locked by the security screen');
    });

    it('asks a two-factor account for a code too, and spends a backup code', async () => {
      const backup = totp.normalizeBackupCode('abcd-2345');
      const acct = await account({ twoFactor: true, backupCodes: [backup, 'FFFF-0000'] });

      const noCode = await patchUser(acct, { password: NEW_PASSWORD, currentPassword: PASSWORD });
      assert.equal(noCode.status, 400);
      assert.equal(((await noCode.json()) as { code?: string }).code, 'code_required');

      const wrongCode = await patchUser(acct, { password: NEW_PASSWORD, currentPassword: PASSWORD, code: '000000' });
      assert.equal(wrongCode.status, 403);
      assert.equal(((await wrongCode.json()) as { code?: string }).code, 'invalid_code');
      assert.ok(await passwordIs(acct.userId, PASSWORD));

      const ok = await patchUser(acct, { password: NEW_PASSWORD, currentPassword: PASSWORD, code: 'abcd-2345' });
      assert.equal(ok.status, 200);
      assert.ok(await passwordIs(acct.userId, NEW_PASSWORD));
      assert.deepEqual((await profile(acct.userId)).backup_codes, ['FFFF-0000'], 'the backup code was not spent');
    });

    it('accepts a current authenticator code', async () => {
      const acct = await account({ twoFactor: true });
      const res = await patchUser(acct, {
        password: NEW_PASSWORD,
        currentPassword: PASSWORD,
        code: totp.currentCode(SECRET),
      });
      assert.equal(res.status, 200);
    });

    it('sends an account with nothing to prove itself with to the reset mail', async () => {
      // Google-only, no second factor: nothing it could present here that the
      // token does not already assert. The reset mail proves the mailbox.
      const acct = await account({ password: false });
      const res = await patchUser(acct, { password: NEW_PASSWORD, currentPassword: 'anything' });

      assert.equal(res.status, 403);
      assert.equal(((await res.json()) as { code?: string }).code, 'reauth_unavailable');
      assert.equal(await storedHash(acct.userId), null);
    });

    it('still lets profile metadata be updated without a password', async () => {
      const acct = await account();
      const res = await patchUser(acct, { data: { full_name: 'Renamed' } });
      assert.equal(res.status, 200);
    });
  });

  describe('two-factor recovery', () => {
    it('refuses to enrol again while enrolled, and leaves the live secret alone', async () => {
      const acct = await account({ twoFactor: true });
      const before = (await profile(acct.userId)).two_factor_secret;

      const res = await twoFactor(acct, { action: 'setup' });
      assert.equal(res.status, 409);
      assert.equal(((await res.json()) as { code?: string }).code, 'two_factor_already_enabled');

      const after = await profile(acct.userId);
      assert.equal(after.two_factor_secret, before, 'the authenticator the clinician has stopped working');
      assert.equal(secretBox.decryptSecret(after.two_factor_secret!), SECRET);
    });

    it('turns two-factor off with a backup code', async () => {
      // The clinician who most needs this is the one without the phone.
      const acct = await account({ twoFactor: true, backupCodes: ['ABCD-EF01'] });

      assert.equal((await twoFactor(acct, { action: 'disable', code: '000000' })).status, 400);
      assert.equal((await profile(acct.userId)).two_factor_enabled, true);

      const res = await twoFactor(acct, { action: 'disable', code: 'abcd-ef01' });
      assert.equal(res.status, 200);
      assert.equal((await profile(acct.userId)).two_factor_enabled, false);
    });

    it('replaces the backup codes when given one of them', async () => {
      const acct = await account({ twoFactor: true, backupCodes: ['ABCD-EF02', 'ABCD-EF03'] });

      const res = await twoFactor(acct, { action: 'regenerate-backup', code: 'ABCDEF02' });
      assert.equal(res.status, 200);
      const { backupCodes } = (await res.json()) as { backupCodes: string[] };
      assert.equal(backupCodes.length, 10);

      const stored = (await profile(acct.userId)).backup_codes ?? [];
      assert.deepEqual(stored, backupCodes);
      assert.ok(!stored.includes('ABCD-EF02') && !stored.includes('ABCD-EF03'), 'the old set still works');
    });

    it('still accepts the authenticator code for both', async () => {
      const acct = await account({ twoFactor: true });
      // Each code is spent by being used, so the two calls need two steps.
      const regen = await twoFactor(acct, { action: 'regenerate-backup', code: totp.currentCode(SECRET, -1) });
      assert.equal(regen.status, 200);
      const off = await twoFactor(acct, { action: 'disable', code: totp.currentCode(SECRET) });
      assert.equal(off.status, 200);
    });
  });

  describe('sign-in history', () => {
    /** Seeds a login_attempts row `hoursAgo` hours old. */
    async function attempt(
      email: string,
      userId: string | null,
      succeeded: boolean,
      reason: string | null,
      hoursAgo: number,
    ): Promise<string> {
      return db.withoutActor(async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO public.login_attempts (email, user_id, succeeded, failure_reason, ip_address, user_agent, created_at)
           VALUES ($1, $2, $3, $4, '203.0.113.7', 'history-test', now() - make_interval(hours => $5::int))
           RETURNING id`,
          [email, userId, succeeded, reason, String(hoursAgo)],
        );
        return rows[0]!.id;
      });
    }

    const history = (acct: Account) =>
      fetch(`${baseUrl}/auth/sign-in-history`, { headers: { Authorization: `Bearer ${acct.token}` } });

    it('shows the account its own attempts, failures included, newest first', async () => {
      const acct = await account({ createdDaysAgo: 3 });
      const someoneElse = await account({ createdDaysAgo: 3 });

      const signedIn = await attempt(acct.email, acct.userId, true, null, 2);
      const wrongPassword = await attempt(acct.email, acct.userId, false, 'bad_password', 3);
      const pending = await attempt(acct.email, acct.userId, true, 'second_factor_pending', 4);
      // Refused before the account was looked up, so no user id on the row.
      const lockedOut = await attempt(acct.email, null, false, 'locked_out', 5);
      // Someone else's, and this address's from before this account existed.
      await attempt(someoneElse.email, someoneElse.userId, true, null, 2);
      await attempt(acct.email, null, false, 'bad_password', 24 * 5);

      const res = await history(acct);
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        attempts: Array<{ id: string; succeeded: boolean; reason: string | null; ipAddress: string | null }>;
        successfulSignIns: number;
        windowDays: number;
      };

      assert.deepEqual(
        body.attempts.map((a) => a.id),
        [signedIn, wrongPassword, pending, lockedOut],
      );
      assert.equal(body.attempts[1]!.succeeded, false);
      assert.equal(body.attempts[1]!.reason, 'bad_password');
      assert.equal(body.attempts[0]!.ipAddress, '203.0.113.7');
      // The password half of a two-factor sign-in is not a second sign-in.
      assert.equal(body.successfulSignIns, 1);
      assert.equal(body.windowDays, 30);
    });

    it('records Google and email-link sign-ins, which used to leave no row', async () => {
      const acct = await account();
      await service.createSessionFor(acct.userId, {});

      const body = (await (await history(acct)).json()) as {
        attempts: Array<{ succeeded: boolean; reason: string | null }>;
        successfulSignIns: number;
      };
      assert.equal(body.attempts.length, 1);
      assert.equal(body.attempts[0]!.succeeded, true);
      assert.equal(body.attempts[0]!.reason, null);
      assert.equal(body.successfulSignIns, 1);
    });

    it('records the password half of a two-factor sign-in as such', async () => {
      const acct = await account({ twoFactor: true });
      const outcome = await service.login(acct.email, PASSWORD, {});
      assert.equal(outcome.requiresTwoFactor, true);

      const body = (await (await history(acct)).json()) as {
        attempts: Array<{ reason: string | null }>;
        successfulSignIns: number;
      };
      assert.deepEqual(body.attempts.map((a) => a.reason), ['second_factor_pending']);
      assert.equal(body.successfulSignIns, 0);
    });
  });

  describe('a password reset and the sign-in lockout', () => {
    async function lockOut(email: string, userId: string | null, ip: string | null, count: number) {
      await db.withoutActor(async (tx) => {
        await tx.query(
          `INSERT INTO public.login_attempts (email, user_id, succeeded, failure_reason, ip_address)
           SELECT $1, $2, false, 'bad_password', $3::inet FROM generate_series(1, $4::int)`,
          [email, userId, ip, String(count)],
        );
      });
    }

    async function reset(userId: string, to: string, ip?: string) {
      const { generateOneTimeToken } = await import('./tokens.js');
      const { resetPassword } = await import('./registration.js');
      const { token, hash } = generateOneTimeToken();
      await db.withoutActor(async (tx) => {
        await tx.query(
          `INSERT INTO public.one_time_tokens (user_id, purpose, token_hash, expires_at)
           VALUES ($1, 'password_reset', $2, now() + interval '1 hour')`,
          [userId, hash],
        );
      });
      await resetPassword(token, to, ip ? { ip } : {});
    }

    it('lifts the per-account lockout, as the lockout message has always promised', async () => {
      const acct = await account();
      await lockOut(acct.email, acct.userId, null, 5);
      await assert.rejects(service.login(acct.email, PASSWORD, {}), { code: 'too_many_attempts' });

      await reset(acct.userId, NEW_PASSWORD);

      const outcome = await service.login(acct.email, NEW_PASSWORD, {});
      assert.equal(outcome.requiresTwoFactor, false);
    });

    it('does not lift the per-address spray ceiling', async () => {
      // An address unique to this test, so no other suite's sign-ins from
      // 127.0.0.1 are refused while it runs.
      const ip = `198.51.100.${Math.floor(Math.random() * 200) + 20}`;
      const acct = await account();
      await lockOut(`acctsec-spray-${randomUUID()}@example.test`, null, ip, 100);
      try {
        await reset(acct.userId, NEW_PASSWORD, ip);
        await assert.rejects(service.login(acct.email, NEW_PASSWORD, { ip }), { code: 'too_many_attempts' });
      } finally {
        await db.withoutActor(async (tx) => {
          await tx.query(`DELETE FROM public.login_attempts WHERE ip_address = $1::inet`, [ip]);
        });
      }
    });
  });

  describe('the account itself', () => {
    it('stores the country chosen at sign-up, and means Canada when there is none', async () => {
      const { register } = await import('./registration.js');
      const us = `acctsec-us-${randomUUID()}@example.test`;
      const unknown = `acctsec-none-${randomUUID()}@example.test`;
      emails.push(us, unknown);
      const usUser = await register(us, PASSWORD, { full_name: 'US', country: 'US' });
      const noneUser = await register(unknown, PASSWORD, { full_name: 'None' });

      assert.equal((await profile(usUser.id)).country, 'US');
      assert.equal((await profile(noneUser.id)).country, 'CA');
    });

    it('defaults a profile created without a country to Canada', async () => {
      // Google sign-in's first visit creates a profile with no country.
      const acct = await account();
      assert.equal((await profile(acct.userId)).country, 'CA');
    });

    it('returns the name and account dates from /auth/me', async () => {
      const acct = await account();
      await db.withoutActor((tx) =>
        tx.query(`UPDATE public.users SET user_metadata = '{"full_name":"Dr. Me"}', last_sign_in_at = now() WHERE id = $1`, [
          acct.userId,
        ]),
      );
      const res = await fetch(`${baseUrl}/auth/me`, { headers: { Authorization: `Bearer ${acct.token}` } });
      const { user } = (await res.json()) as {
        user: { userMetadata: { full_name?: string }; created_at?: string; last_sign_in_at?: string };
      };
      assert.equal(user.userMetadata.full_name, 'Dr. Me');
      assert.ok(user.created_at && !Number.isNaN(Date.parse(user.created_at)));
      assert.ok(user.last_sign_in_at);
    });

    it('tells an email-link sign-in when it removed a password set before the address was verified', async () => {
      // The takeover defence (createSessionFor) is right to drop that
      // password. Doing it silently left the clinician with a password that
      // stopped working for no reason anyone told them.
      const { register } = await import('./registration.js');
      const { generateOneTimeToken } = await import('./tokens.js');
      const email = `acctsec-cleared-${randomUUID()}@example.test`;
      emails.push(email);
      const { id } = await register(email, PASSWORD, { full_name: 'Unverified' });

      const link = async () => {
        const { token, hash } = generateOneTimeToken();
        await db.withoutActor((tx) =>
          tx.query(
            `INSERT INTO public.one_time_tokens (user_id, purpose, token_hash, expires_at)
             VALUES ($1, 'magic_link', $2, now() + interval '15 minutes')`,
            [id, hash],
          ),
        );
        const res = await fetch(`${baseUrl}/auth/magic-link/consume`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });
        return (await res.json()) as { accessToken?: string; passwordCleared?: boolean };
      };

      const first = await link();
      assert.ok(first.accessToken);
      assert.equal(first.passwordCleared, true);
      assert.equal(await storedHash(id), null);

      // Nothing left to clear the second time.
      assert.equal((await link()).passwordCleared, false);
    });

    it('says whether Google sign-in is available', async () => {
      const saved = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET };
      try {
        delete process.env.GOOGLE_CLIENT_ID;
        delete process.env.GOOGLE_CLIENT_SECRET;
        assert.deepEqual(await (await fetch(`${baseUrl}/auth/providers`)).json(), { google: false });

        // And the start route answers a browser with a page it can explain,
        // not a JSON 503 in the address bar.
        const start = await fetch(`${baseUrl}/auth/google/start`, { redirect: 'manual' });
        assert.equal(start.status, 302);
        assert.match(start.headers.get('location') ?? '', /\/auth\?error=not_configured$/);

        process.env.GOOGLE_CLIENT_ID = 'id';
        process.env.GOOGLE_CLIENT_SECRET = 'secret';
        assert.deepEqual(await (await fetch(`${baseUrl}/auth/providers`)).json(), { google: true });
      } finally {
        if (saved.id === undefined) delete process.env.GOOGLE_CLIENT_ID;
        else process.env.GOOGLE_CLIENT_ID = saved.id;
        if (saved.secret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
        else process.env.GOOGLE_CLIENT_SECRET = saved.secret;
      }
    });
  });
});
