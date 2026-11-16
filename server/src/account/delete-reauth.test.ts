import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * What it takes to destroy a clinic's records (ported from origin/main #118,
 * with the all-or-nothing checks from 88ceb8d5).
 *
 * POST /account/delete was `authenticate` and nothing else: a bearer token was
 * the whole requirement for irreversibly deleting every chart a physician
 * holds. These drive the real route and then assert on the data, because the
 * claim that matters is whether the patient row is still there afterwards.
 *
 * Requires a database, gated like the other integration tests. Synthetic data.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

const PASSWORD = 'Delete-Reauth-Test-42';

describe('deleting an account needs more than a session', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let currentCode: typeof import('../auth/totp.js').currentCode;

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.LOGIN_REQUESTS_PER_MINUTE = '10000';
    // The shipped limit is three an hour, which this suite would spend before
    // it had shown that any of the credentials work. The limiter has its own
    // test below, at the real default.
    process.env.ACCOUNT_DELETE_ATTEMPTS_PER_HOUR = '10000';

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    ({ currentCode } = await import('../auth/totp.js'));

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    await new Promise<void>((r) => api?.close(() => r()));
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  interface Account {
    userId: string;
    patientId: string;
    token: string;
  }

  /** A physician with one patient, so "was the deletion refused" is asked of the data. */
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
         VALUES ($1, 'Delete Reauth', $2, $3)
         ON CONFLICT (user_id) DO UPDATE
           SET full_name = EXCLUDED.full_name,
               two_factor_enabled = EXCLUDED.two_factor_enabled,
               two_factor_secret = EXCLUDED.two_factor_secret`,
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

  const deleteAccount = (acct: Account, body: Record<string, unknown> = {}, url = baseUrl) =>
    fetch(`${url}/account/delete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${acct.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  async function chartSurvives(acct: Account): Promise<boolean> {
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query(`SELECT 1 FROM public.patients WHERE id = $1`, [acct.patientId]);
      return rows.length > 0;
    });
  }

  async function userSurvives(acct: Account): Promise<boolean> {
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query(`SELECT 1 FROM public.users WHERE id = $1`, [acct.userId]);
      return rows.length > 0;
    });
  }

  it('refuses a session with no credential behind it', async () => {
    const acct = await account();
    const res = await deleteAccount(acct);

    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { code?: string }).code, 'password_required');
    assert.ok(await chartSurvives(acct), 'the chart was deleted anyway');
  });

  it('refuses a wrong password', async () => {
    const acct = await account();
    const res = await deleteAccount(acct, { password: 'not-the-password' });

    assert.equal(res.status, 403);
    assert.ok(await chartSurvives(acct));
  });

  it('does not count a wrong password toward the sign-in lockout', async () => {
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
    const acct = await account();
    const res = await deleteAccount(acct, { password: PASSWORD });

    assert.equal(res.status, 200);
    assert.equal(await chartSurvives(acct), false, 'the deletion did not happen');
    assert.equal(await userSurvives(acct), false);
  });

  it('asks a two-factor account for its code as well, and refuses a replayed one', async () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const { encryptSecret } = await import('../auth/secretBox.js');
    const acct = await account({ twoFactor: encryptSecret(secret) });

    const withoutCode = await deleteAccount(acct, { password: PASSWORD });
    assert.equal(withoutCode.status, 400);
    assert.equal(((await withoutCode.json()) as { code?: string }).code, 'code_required');
    assert.ok(await chartSurvives(acct));

    const wrongCode = await deleteAccount(acct, { password: PASSWORD, code: '000000' === currentCode(secret) ? '111111' : '000000' });
    assert.equal(wrongCode.status, 403);
    assert.ok(await chartSurvives(acct));

    // A code already accepted for this account (say, at sign-in) cannot be replayed here.
    const { acceptTotp } = await import('../auth/totp-replay.js');
    const used = currentCode(secret);
    assert.equal(await db.withoutActor((tx) => acceptTotp(tx, acct.userId, secret, used)), 'accepted');
    const replay = await deleteAccount(acct, { password: PASSWORD, code: used });
    assert.equal(replay.status, 403);
    assert.equal(((await replay.json()) as { code?: string }).code, 'code_reused');
    assert.ok(await chartSurvives(acct));

    // The next step's code is fresh. (Accepted within the ±1 step window.)
    const right = await deleteAccount(acct, { password: PASSWORD, code: currentCode(secret, 1) });
    assert.equal(right.status, 200);
    assert.equal(await chartSurvives(acct), false);
  });

  it('refuses an account that has nothing to prove itself with', async () => {
    const acct = await account({ password: false });
    const res = await deleteAccount(acct, { password: PASSWORD });

    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { code?: string }).code, 'no_second_proof');
    assert.ok(await chartSurvives(acct));
  });

  it('lets an OAuth account delete with its second factor alone', async () => {
    const secret = 'JBSWY3DPEHPK3PXQ';
    const { encryptSecret } = await import('../auth/secretBox.js');
    const acct = await account({ password: false, twoFactor: encryptSecret(secret) });

    const res = await deleteAccount(acct, { code: currentCode(secret) });
    assert.equal(res.status, 200);
    assert.equal(await chartSurvives(acct), false);
  });

  it('accepts a backup code, without consuming it', async () => {
    const secret = 'JBSWY3DPEHPK3PXR';
    const { encryptSecret } = await import('../auth/secretBox.js');
    const acct = await account({ twoFactor: encryptSecret(secret) });
    const { normalizeBackupCode } = await import('../auth/totp.js');
    const backup = normalizeBackupCode('abcd-efgh');
    await db.withoutActor(async (tx) => {
      await tx.query(`UPDATE public.profiles SET backup_codes = $1 WHERE user_id = $2`, [[backup], acct.userId]);
    });

    const res = await deleteAccount(acct, { password: PASSWORD, code: 'abcd-efgh' });
    assert.equal(res.status, 200);
    assert.equal(await chartSurvives(acct), false);
  });

  it('stops the endpoint being a place to grind at a password', async () => {
    // At the shipped default. The limiter reads the value when the route is
    // built, so this needs its own app.
    const prior = process.env.ACCOUNT_DELETE_ATTEMPTS_PER_HOUR;
    delete process.env.ACCOUNT_DELETE_ATTEMPTS_PER_HOUR;
    const { buildApp } = await import('../app.js');
    const limited = createServer(buildApp());
    process.env.ACCOUNT_DELETE_ATTEMPTS_PER_HOUR = prior;
    await new Promise<void>((r) => limited.listen(0, '127.0.0.1', r));
    const limitedUrl = `http://127.0.0.1:${(limited.address() as { port: number }).port}`;

    try {
      const acct = await account();
      const attempt = () => deleteAccount(acct, { password: 'wrong' }, limitedUrl);

      assert.equal((await attempt()).status, 403);
      assert.equal((await attempt()).status, 403);
      assert.equal((await attempt()).status, 403);

      const fourth = await attempt();
      assert.equal(fourth.status, 429);
      assert.ok(fourth.headers.get('retry-after'), 'a 429 must say when to come back');
      assert.ok(await chartSurvives(acct));
    } finally {
      await new Promise<void>((r) => limited.close(() => r()));
    }
  });

  it('deletes lab results that a lab order points at, instead of leaving them behind', async () => {
    // lab_orders.result_id is NO ACTION against lab_results. Deleting results
    // first failed, was skipped, and the request still reported success with
    // the results left in the database.
    const acct = await account();
    const resultId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.lab_results (id, physician_id, patient_id, patient_name, test_name, test_date)
         VALUES ($1, $2, $3, 'Chart Survives', 'Synthetic CBC', current_date)`,
        [resultId, acct.userId, acct.patientId],
      );
      await tx.query(
        `INSERT INTO public.lab_orders (physician_id, patient_id, patient_name, test_name, result_id)
         VALUES ($1, $2, 'Chart Survives', 'Synthetic CBC', $3)`,
        [acct.userId, acct.patientId, resultId],
      );
    });

    const res = await deleteAccount(acct, { password: PASSWORD });
    assert.equal(res.status, 200);
    const left = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT (SELECT count(*) FROM public.lab_results WHERE physician_id = $1)
              + (SELECT count(*) FROM public.lab_orders WHERE physician_id = $1) AS n`,
        [acct.userId],
      );
      return Number(rows[0]!.n);
    });
    assert.equal(left, 0, 'lab rows were left behind under a "permanently deleted" message');
  });

  it('is all or nothing: a table that cannot be cleaned fails the request and deletes nothing', async () => {
    const acct = await account();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.note_templates (physician_id, name) VALUES ($1, 'Synthetic template')`,
        [acct.userId],
      );
    });

    // A test-only trigger that refuses this account's note_templates delete,
    // standing in for any per-table failure. note_templates is cleaned last and
    // nothing references it, so the old per-table SAVEPOINT skipped it and
    // committed everything else as a "success". Scoped to this physician so
    // concurrent suites are unaffected, and dropped afterwards.
    const fn = `test_refuse_template_delete_${acct.userId.replace(/-/g, '')}`;
    await db.withoutActor(async (tx) => {
      await tx.query(
        `CREATE FUNCTION public.${fn}() RETURNS trigger LANGUAGE plpgsql AS $f$
         BEGIN
           IF OLD.physician_id = '${acct.userId}'::uuid THEN RAISE EXCEPTION 'synthetic refusal'; END IF;
           RETURN OLD;
         END $f$`,
      );
      await tx.query(`CREATE TRIGGER ${fn} BEFORE DELETE ON public.note_templates FOR EACH ROW EXECUTE FUNCTION public.${fn}()`);
    });

    try {
      const res = await deleteAccount(acct, { password: PASSWORD });
      assert.equal(res.status, 500);
      assert.ok(await chartSurvives(acct), 'earlier tables were deleted despite the failure');
      assert.ok(await userSurvives(acct));
    } finally {
      await db.withoutActor(async (tx) => {
        await tx.query(`DROP TRIGGER IF EXISTS ${fn} ON public.note_templates`);
        await tx.query(`DROP FUNCTION IF EXISTS public.${fn}()`);
      });
    }
  });
});
