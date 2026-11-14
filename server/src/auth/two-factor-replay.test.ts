import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Two-factor settings are the second factor's own business, and a code works once.
 *
 * TWO CLAIMS, ONE FILE, because the second depends on the first.
 *
 * 1. The columns behind two-factor cannot be written through the data API.
 *    profiles is editable by its owner so a clinician can change their name,
 *    and nothing said which columns. One PATCH set two_factor_enabled = false
 *    with no code, or replaced backup_codes with ones the caller picked,
 *    undoing every rule the 2FA routes enforce. Found by sending it to a
 *    running API.
 * 2. A TOTP code is accepted once (RFC 6238 section 5.2). A code is good for
 *    about 90 seconds, and one seen in that time could be replayed by anyone.
 *    That only means something if the record of the last accepted step cannot
 *    be reset from the client, which is the first claim.
 *
 * Ported from origin/main fdc263ec (#180) for the live build: migration 0012
 * here (0031 on main); regenerate/disable on live take an authenticator code
 * only, and the account-deletion door is covered by its own suite.
 *
 * Requires a database, gated like the other integration tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

const PASSWORD = 'Two-Factor-Replay-Test-42';
const SECRET = 'JBSWY3DPEHPK3PXP';

describe('two-factor columns and code reuse', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let totp: typeof import('./totp.js');
  let secretBox: typeof import('./secretBox.js');
  let hashPassword: typeof import('./password.js').hashPassword;
  const emails: string[] = [];

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.LOGIN_REQUESTS_PER_MINUTE = '10000';
    // A throwaway 32-byte key if the run did not supply one.
    process.env.TOTP_ENCRYPTION_KEY ??= (await import('node:crypto')).randomBytes(32).toString('base64');
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    totp = await import('./totp.js');
    secretBox = await import('./secretBox.js');
    ({ hashPassword } = await import('./password.js'));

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

  interface Account { userId: string; email: string; token: string }

  // Live is paid-only: the data API answers 402 without an active plan.
  const subscribe = (tx: { query: (sql: string, values?: unknown[]) => Promise<unknown> }, userId: string) =>
    tx.query(
      `INSERT INTO public.gptdoc_subscriptions (user_id, status, plan_key) VALUES ($1, 'active', 'pro_monthly')
       ON CONFLICT (user_id) DO UPDATE SET status = 'active', plan_key = 'pro_monthly'`,
      [userId],
    );

  async function account(backupCodes: string[] = ['ABCD-EF01', 'ABCD-EF02']): Promise<Account> {
    const userId = randomUUID();
    const email = `tfa-replay-${userId}@example.test`;
    emails.push(email);
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, encrypted_password, email_confirmed_at) VALUES ($1, $2, $3, now())`,
        [userId, email, await hashPassword(PASSWORD)],
      );
      await tx.query(
        `INSERT INTO public.profiles (user_id, full_name, two_factor_enabled, two_factor_secret, backup_codes)
         VALUES ($1, 'Replay Test', true, $2, $3)`,
        [userId, secretBox.encryptSecret(SECRET), backupCodes],
      );
      await subscribe(tx, userId);
    });
    const { issueAccessToken } = await import('./tokens.js');
    return { userId, email, token: await issueAccessToken({ userId, email }) };
  }

  const send = (acct: Account, method: string, path: string, body?: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${acct.token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const twoFactor = (acct: Account, body: Record<string, unknown>) => send(acct, 'POST', '/auth/2fa', body);

  async function profile(userId: string) {
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{
        full_name: string; two_factor_enabled: boolean; two_factor_secret: string | null;
        backup_codes: string[] | null; two_factor_last_step: string | null;
      }>(
        `SELECT full_name, two_factor_enabled, two_factor_secret, backup_codes, two_factor_last_step
           FROM public.profiles WHERE user_id = $1`,
        [userId],
      );
      return rows[0]!;
    });
  }

  const login = (email: string) =>
    fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
  const verify2fa = (pendingToken: string, code: string) =>
    fetch(`${baseUrl}/auth/login/verify-2fa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pendingToken, code }),
    });
  async function pending(email: string): Promise<string> {
    const res = await login(email);
    assert.equal(res.status, 200);
    return ((await res.json()) as { pendingToken: string }).pendingToken;
  }

  describe('the protected columns', () => {
    for (const [column, value] of [
      ['two_factor_enabled', false],
      ['backup_codes', ['ZZZZ-ZZZZ']],
      ['two_factor_secret', 'not-a-real-secret'],
      ['two_factor_last_step', 0],
    ] as const) {
      it(`refuses a PATCH of ${column} through the data API, and leaves the row alone`, async () => {
        const acct = await account();
        const before = await profile(acct.userId);
        const res = await send(acct, 'PATCH', `/data/profiles?user_id=eq.${acct.userId}`, { [column]: value });
        assert.equal(res.status, 403, await res.text());
        assert.deepEqual(await profile(acct.userId), before);
      });
    }

    it('still lets the owner edit the rest of their profile', async () => {
      const acct = await account();
      const res = await send(acct, 'PATCH', `/data/profiles?user_id=eq.${acct.userId}`, { full_name: 'Renamed Clinician' });
      assert.equal(res.status, 200, await res.text());
      assert.equal((await profile(acct.userId)).full_name, 'Renamed Clinician');
    });

    it('refuses to enrol two-factor by inserting a profile row that carries it', async () => {
      const userId = randomUUID();
      const email = `tfa-replay-${userId}@example.test`;
      emails.push(email);
      await db.withoutActor((tx) =>
        tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [userId, email])
          .then(() => subscribe(tx, userId)),
      );
      const { issueAccessToken } = await import('./tokens.js');
      const acct = { userId, email, token: await issueAccessToken({ userId, email }) };
      const res = await send(acct, 'POST', '/data/profiles', {
        user_id: userId, full_name: 'Sneaky', two_factor_enabled: true, backup_codes: ['AAAA-BBBB'],
      });
      assert.equal(res.status, 403, await res.text());
      const rows = await db.withoutActor((tx) => tx.query(`SELECT 1 FROM public.profiles WHERE user_id = $1`, [userId]));
      assert.equal(rows.rowCount, 0);
    });

    it('does not get in the way of the 2FA routes themselves', async () => {
      const acct = await account(['ABCD-EF01']);
      const regen = await twoFactor(acct, { action: 'regenerate-backup', code: totp.currentCode(SECRET) });
      assert.equal(regen.status, 200, await regen.text());
      const off = await twoFactor(acct, { action: 'disable', code: totp.currentCode(SECRET, 1) });
      assert.equal(off.status, 200, await off.text());
      assert.equal((await profile(acct.userId)).two_factor_enabled, false);
    });
  });

  describe('a code is accepted once', () => {
    it('signs in once with a code, then refuses the same code, then accepts the next step', async () => {
      const acct = await account();
      const code = totp.currentCode(SECRET);

      const first = await verify2fa(await pending(acct.email), code);
      assert.equal(first.status, 200, await first.text());

      const again = await verify2fa(await pending(acct.email), code);
      assert.equal(again.status, 401);

      const next = await verify2fa(await pending(acct.email), totp.currentCode(SECRET, 1));
      assert.equal(next.status, 200, await next.text());
    });

    it('refuses an earlier step once a later one has been accepted', async () => {
      const acct = await account();
      assert.equal((await verify2fa(await pending(acct.email), totp.currentCode(SECRET, 1))).status, 200);
      // Still inside the drift window, and a real code, but older than the last one used.
      const older = await verify2fa(await pending(acct.email), totp.currentCode(SECRET, 0));
      assert.equal(older.status, 401);
    });

    it('lets two requests race with one code and accepts exactly one', async () => {
      const acct = await account();
      const code = totp.currentCode(SECRET);
      const tokens = await Promise.all([pending(acct.email), pending(acct.email), pending(acct.email)]);
      const results = await Promise.all(tokens.map((t) => verify2fa(t, code)));
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 401, 401]);
    });

    it('spends the enrolment code: it cannot then sign in', async () => {
      const acct = await account();
      await db.withoutActor((tx) =>
        tx.query(`UPDATE public.profiles SET two_factor_enabled = false, backup_codes = NULL WHERE user_id = $1`, [acct.userId]),
      );
      const confirm = await twoFactor(acct, { action: 'verify-setup', code: totp.currentCode(SECRET) });
      assert.equal(confirm.status, 200, await confirm.text());
      const signIn = await verify2fa(await pending(acct.email), totp.currentCode(SECRET));
      assert.equal(signIn.status, 401);
    });

    it('tells a signed-in clinician a reused code was just used, rather than wrong', async () => {
      const acct = await account();
      const code = totp.currentCode(SECRET);
      assert.equal((await twoFactor(acct, { action: 'verify', code })).status, 200);
      const again = await twoFactor(acct, { action: 'verify', code });
      assert.equal(again.status, 400);
      const body = (await again.json()) as { code?: string; error: string };
      assert.equal(body.code, 'code_already_used');
      assert.match(body.error, /wait for the next code/i);
    });

    it('applies across every door that asks for a code, not only the one that saw it', async () => {
      const acct = await account();
      const code = totp.currentCode(SECRET);
      // Spent by a password change...
      const changed = await send(acct, 'PATCH', '/auth/user', {
        password: 'Changed-Replay-Test-43', currentPassword: PASSWORD, code,
      });
      assert.equal(changed.status, 200, await changed.text());
      // ...so it can neither turn two-factor off nor regenerate the backup codes.
      for (const attempt of [
        twoFactor(acct, { action: 'disable', code }),
        twoFactor(acct, { action: 'regenerate-backup', code }),
      ]) {
        assert.equal((await attempt).status, 400);
      }
      assert.equal((await profile(acct.userId)).two_factor_enabled, true);
    });

    it('does not count a wrong code as a use', async () => {
      const acct = await account();
      assert.equal((await twoFactor(acct, { action: 'verify', code: '000000' })).status, 400);
      assert.equal((await profile(acct.userId)).two_factor_last_step, null);
      assert.equal((await twoFactor(acct, { action: 'verify', code: totp.currentCode(SECRET) })).status, 200);
      assert.notEqual((await profile(acct.userId)).two_factor_last_step, null);
    });

    it('still consumes a backup code once, as before', async () => {
      const acct = await account(['ABCD-EF01', 'ABCD-EF02']);
      const first = await twoFactor(acct, { action: 'verify', code: 'abcd-ef01' });
      assert.equal(first.status, 200);
      assert.equal(((await first.json()) as { remainingBackupCodes: number }).remainingBackupCodes, 1);
      assert.equal((await twoFactor(acct, { action: 'verify', code: 'ABCDEF01' })).status, 400);
    });
  });

  describe('wrong codes on the signed-in 2FA actions', () => {
    it('locks disable after five wrong codes, even when they arrive at once, and keeps 2FA on', async () => {
      const acct = await account();
      const burst = await Promise.all(
        Array.from({ length: 8 }, () => twoFactor(acct, { action: 'disable', code: '000000' })),
      );
      const statuses = burst.map((r) => r.status).sort();
      assert.equal(statuses.filter((s) => s === 400).length, 5, `statuses: ${statuses.join(',')}`);
      assert.equal(statuses.filter((s) => s === 429).length, 3);

      // Locked: even the right code is refused until the window passes.
      const right = await twoFactor(acct, { action: 'disable', code: totp.currentCode(SECRET) });
      assert.equal(right.status, 429);
      assert.equal((await profile(acct.userId)).two_factor_enabled, true);
    });
  });
});
