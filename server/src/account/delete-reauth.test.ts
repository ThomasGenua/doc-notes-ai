import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * What it takes to destroy a clinic's records.
 *
 * POST /account/delete was `authenticate` and nothing else. A bearer token was
 * the whole requirement for irreversibly deleting every chart, note,
 * prescription and lab result belonging to a physician — no password, no
 * second factor, no rate limit, no undo. A borrowed laptop or a token lifted
 * from a proxy log was enough, and the operation is not recoverable by
 * anything short of a backup restore.
 *
 * The dialog's "type DELETE to confirm" is the browser checking itself. It
 * never reached the server and nothing about it was verifiable there.
 *
 * These drive the real route and then assert on the data, because the claim
 * that matters is not the status code — it is whether the patient row is still
 * there afterwards. A 401 that deleted the chart anyway would be the worst
 * outcome available.
 *
 * Requires a database, gated like the other integration tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

const PASSWORD = 'Delete-Reauth-Test-42';

describe('deleting an account needs more than a session', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let tokens: typeof import('../auth/tokens.js');
  let currentCode: typeof import('../auth/totp.js').currentCode;

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.LOGIN_REQUESTS_PER_MINUTE = '10000';
    // The production limit is three an hour, which this suite would spend
    // before it had shown that any of the credentials work. The limiter has
    // its own test below, at the real default.
    process.env.ACCOUNT_DELETE_ATTEMPTS_PER_HOUR = '10000';

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    tokens = await import('../auth/tokens.js');
    ({ currentCode } = await import('../auth/totp.js'));

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  interface Account {
    userId: string;
    patientId: string;
    token: string;
  }

  /**
   * A physician with one patient on their list, so "was the deletion refused"
   * can be asked of the data rather than of the response.
   */
  async function account(opts: { password?: boolean; twoFactor?: string | null } = {}): Promise<Account> {
    const userId = randomUUID();
    const patientId = randomUUID();
    const email = `delete-reauth-${userId}@test.local`;
    const { hashPassword } = await import('../auth/password.js');
    const encrypted = opts.password === false ? null : await hashPassword(PASSWORD);

    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, encrypted_password, email_confirmed_at)
         VALUES ($1, $2, $3, now())`,
        [userId, email, encrypted],
      );
      await tx.query(
        `INSERT INTO public.profiles (user_id, full_name, two_factor_enabled, two_factor_secret)
         VALUES ($1, 'Delete Reauth', $2, $3)`,
        [userId, Boolean(opts.twoFactor), opts.twoFactor ?? null],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Chart', 'Survives')`,
        [patientId, userId],
      );
    });

    const { issueAccessToken } = await import('../auth/tokens.js');
    return { userId, patientId, token: await issueAccessToken({ userId, email }) };
  }

  const deleteAccount = (acct: Account, body: Record<string, unknown> = {}) =>
    fetch(`${baseUrl}/account/delete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${acct.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  /** Whether the chart is still there. The only assertion that really counts. */
  async function chartSurvives(acct: Account): Promise<boolean> {
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query(`SELECT 1 FROM public.patients WHERE id = $1`, [
        acct.patientId,
      ]);
      return rows.length > 0;
    });
  }

  it('refuses a session with no credential behind it', async () => {
    // The request that used to work: a valid token, an empty body.
    const acct = await account();
    const res = await deleteAccount(acct);

    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { code?: string }).code, 'password_required');
    assert.ok(await chartSurvives(acct), 'the chart was deleted anyway');
  });

  it('refuses a wrong password', async () => {
    const acct = await account();
    const res = await deleteAccount(acct, { password: 'not-the-password' });

    assert.equal(res.status, 401);
    assert.ok(await chartSurvives(acct));
  });

  it('does not count a wrong password toward the sign-in lockout', async () => {
    // Verified directly rather than through login(), on purpose. Counting it
    // would make a typo on this screen a step toward locking a clinician out
    // of their own account — and would give anyone holding a token a way to do
    // that deliberately, three times an hour, without deleting anything.
    const acct = await account();
    await deleteAccount(acct, { password: 'not-the-password' });

    const attempts = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.login_attempts WHERE user_id = $1`,
        [acct.userId],
      );
      return Number(rows[0]!.n);
    });
    assert.equal(attempts, 0);
  });

  it('deletes when the password is right', async () => {
    // The premise. A gate that refuses everything is not a gate.
    const acct = await account();
    const res = await deleteAccount(acct, { password: PASSWORD });

    assert.equal(res.status, 200);
    assert.equal(await chartSurvives(acct), false, 'the deletion did not happen');
  });

  it('asks a two-factor account for its code as well', async () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const { encryptSecret } = await import('../auth/secretBox.js');
    const acct = await account({ twoFactor: encryptSecret(secret) });

    const withoutCode = await deleteAccount(acct, { password: PASSWORD });
    assert.equal(withoutCode.status, 400);
    assert.equal(((await withoutCode.json()) as { code?: string }).code, 'code_required');
    assert.ok(await chartSurvives(acct));

    const wrongCode = await deleteAccount(acct, { password: PASSWORD, code: '000000' });
    assert.equal(wrongCode.status, 401);
    assert.ok(await chartSurvives(acct));

    const right = await deleteAccount(acct, { password: PASSWORD, code: currentCode(secret) });
    assert.equal(right.status, 200);
    assert.equal(await chartSurvives(acct), false);
  });

  it('refuses an account that has nothing to prove itself with', async () => {
    // OAuth-only, no second factor. There is nothing it could present that the
    // bearer token does not already assert, so the answer is not to wave it
    // through — it is to say so. An obstacle, and a smaller one than a
    // deletion nobody can undo.
    const acct = await account({ password: false });
    const res = await deleteAccount(acct, { password: PASSWORD });

    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { code?: string }).code, 'no_second_proof');
    assert.ok(await chartSurvives(acct));
  });

  it('lets an OAuth account delete with its second factor alone', async () => {
    // No password to give, and the code is a real proof. Requiring a password
    // it does not have would lock it out of its own deletion.
    const secret = 'JBSWY3DPEHPK3PXQ';
    const { encryptSecret } = await import('../auth/secretBox.js');
    const acct = await account({ password: false, twoFactor: encryptSecret(secret) });

    const res = await deleteAccount(acct, { code: currentCode(secret) });
    assert.equal(res.status, 200);
    assert.equal(await chartSurvives(acct), false);
  });

  it('stops the endpoint being a place to grind at a password', async () => {
    // At the shipped default. The re-authentication is the control; this
    // bounds what a token that has already been taken is worth, and keeps the
    // wrong-password path from becoming an unlimited oracle just because it
    // deliberately does not feed the sign-in lockout.
    const { config } = await import('../config.js');
    const prior = config.ACCOUNT_DELETE_ATTEMPTS_PER_HOUR;
    config.ACCOUNT_DELETE_ATTEMPTS_PER_HOUR = 3;
    // The limiter reads the value when the route is built, so this needs its
    // own app rather than the shared one.
    const { buildApp } = await import('../app.js');
    const limited = createServer(buildApp());
    await new Promise<void>((r) => limited.listen(0, '127.0.0.1', r));
    const limitedUrl = `http://127.0.0.1:${(limited.address() as { port: number }).port}`;

    try {
      const acct = await account();
      const attempt = () =>
        fetch(`${limitedUrl}/account/delete`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${acct.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: 'wrong' }),
        });

      assert.equal((await attempt()).status, 401);
      assert.equal((await attempt()).status, 401);
      assert.equal((await attempt()).status, 401);

      const fourth = await attempt();
      assert.equal(fourth.status, 429);
      assert.ok(fourth.headers.get('retry-after'), 'a 429 must say when to come back');
      assert.ok(await chartSurvives(acct));
    } finally {
      config.ACCOUNT_DELETE_ATTEMPTS_PER_HOUR = prior;
      await new Promise<void>((r) => limited.close(() => r()));
    }
  });

  it('accepts a backup code, without consuming it', async () => {
    // Somebody deleting their account may well be doing it from the phone they
    // lost the authenticator on. Not consumed because the account is about to
    // stop existing either way, and a proof of possession is all this is.
    const secret = 'JBSWY3DPEHPK3PXR';
    const { encryptSecret } = await import('../auth/secretBox.js');
    const acct = await account({ twoFactor: encryptSecret(secret) });
    const { normalizeBackupCode } = await import('../auth/totp.js');
    const backup = normalizeBackupCode('abcd-efgh');
    await db.withoutActor(async (tx) => {
      await tx.query(`UPDATE public.profiles SET backup_codes = $1 WHERE user_id = $2`, [
        [backup],
        acct.userId,
      ]);
    });

    const res = await deleteAccount(acct, { password: PASSWORD, code: 'abcd-efgh' });
    assert.equal(res.status, 200);
    assert.equal(await chartSurvives(acct), false);
  });
});
