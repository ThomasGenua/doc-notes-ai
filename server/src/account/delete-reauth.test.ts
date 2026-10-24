import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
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

  // ---------------------------------------------------------------------------
  // What the deletion actually removes. A clinician who has used the app has
  // vitals (append-only, patient required), signed notes, dictation, started
  // visits, submitted OHIP claims, tasks — each guarded by a trigger or a
  // NO ACTION reference that made the delete roll back with a 500.
  // ---------------------------------------------------------------------------

  interface UsedChart {
    patientId: string;
    noteId: string;
    appointmentId: string;
  }

  /** A physician's account with a realistically used chart. */
  async function usedAccount(): Promise<Account & UsedChart & { otherPatientId: string }> {
    const acct = await account();
    const appointmentId = randomUUID();
    const noteId = randomUUID();
    const originalVitals = randomUUID();
    const labResultId = randomUUID();
    const labOrderId = randomUUID();
    const taskId = randomUUID();
    const otherPatientId = randomUUID();

    await db.withoutActor(async (tx) => {
      const { userId, patientId } = acct;
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'Second', 'Chart')`,
        [otherPatientId, userId],
      );
      // A visit that ran to completion.
      await tx.query(
        `INSERT INTO public.appointments (id, physician_id, patient_id, patient_name, scheduled_at, status)
         VALUES ($1, $2, $3, 'Chart Survives', now() - interval '2 days', 'scheduled')`,
        [appointmentId, userId, patientId],
      );
      await tx.query(`UPDATE public.appointments SET status = 'checked-in' WHERE id = $1`, [appointmentId]);
      await tx.query(`UPDATE public.appointments SET status = 'completed' WHERE id = $1`, [appointmentId]);

      // Vitals and a correction of them.
      await tx.query(
        `INSERT INTO public.vitals (id, physician_id, patient_id, patient_name, heart_rate) VALUES ($1, $2, $3, 'Chart Survives', 80)`,
        [originalVitals, userId, patientId],
      );
      await tx.query(
        `INSERT INTO public.vitals (physician_id, patient_id, patient_name, heart_rate, supersedes_id, correction_reason)
         VALUES ($1, $2, 'Chart Survives', 84, $3, 'Cuff slipped')`,
        [userId, patientId, originalVitals],
      );

      // A draft note on the visit, dictated onto, then signed. Signing hands
      // it to the EMR hand-off ledger, which holds NO ACTION references to the user.
      await tx.query(
        `INSERT INTO public.patient_notes (id, physician_id, patient_id, appointment_id, patient_name, notes, status)
         VALUES ($1, $2, $3, $4, 'Chart Survives', 'Cough.', 'soap_pending')`,
        [noteId, userId, patientId, appointmentId],
      );
      await tx.query(
        `INSERT INTO public.note_supplements (note_id, patient_id, physician_id, body, kind)
         VALUES ($1, $2, $3, 'Also night sweats.', 'finding')`,
        [noteId, patientId, userId],
      );
      await tx.query(`UPDATE public.patient_notes SET status = 'approved' WHERE id = $1`, [noteId]);

      // A submitted OHIP claim in a batch.
      const batch = await tx.query(
        `INSERT INTO public.ohip_claim_batches
           (physician_id, batch_sequence, group_number, provider_number, specialty_code, file_name, file_sha256, claim_count, total_fee_cents, moh_office_code)
         VALUES ($1, 1, 'ABCD', '123456', '00', 'HB0000.001', $2, 1, 1000, 'G') RETURNING id`,
        [userId, 'a'.repeat(64)],
      );
      const claim = await tx.query(
        `INSERT INTO public.ohip_claims (physician_id, patient_id, note_id, health_number, patient_dob, batch_id)
         VALUES ($1, $2, $3, '1234567890', '1980-01-01', $4) RETURNING id`,
        [userId, patientId, noteId, batch.rows[0].id],
      );
      for (const status of ['ready', 'batched', 'submitted']) {
        await tx.query(`UPDATE public.ohip_claims SET status = $2 WHERE id = $1`, [claim.rows[0].id, status]);
      }

      // A lab order that points at its result, and a message about the order.
      await tx.query(
        `INSERT INTO public.lab_results (id, physician_id, patient_id, patient_name, test_name, test_date)
         VALUES ($1, $2, $3, 'Chart Survives', 'HbA1c', '2026-01-02')`,
        [labResultId, userId, patientId],
      );
      await tx.query(
        `INSERT INTO public.lab_orders (id, physician_id, patient_id, patient_name, test_name, result_id)
         VALUES ($1, $2, $3, 'Chart Survives', 'HbA1c', $4)`,
        [labOrderId, userId, patientId, labResultId],
      );
      await tx.query(
        `INSERT INTO public.interop_messages (physician_id, patient_id, lab_order_id, direction, kind, control_id, payload)
         VALUES ($1, $2, $3, 'outbound', 'hl7_orm', $4, 'MSH|...')`,
        [userId, patientId, labOrderId, randomUUID().slice(0, 8)],
      );

      // Billing and paperwork tied to the chart.
      await tx.query(
        `INSERT INTO public.superbills (physician_id, patient_id, appointment_id, patient_name, service_date)
         VALUES ($1, $2, $3, 'Chart Survives', '2026-01-02')`,
        [userId, patientId, appointmentId],
      );
      await tx.query(`INSERT INTO public.patient_payments (patient_id, amount) VALUES ($1, 25)`, [patientId]);
      await tx.query(
        `INSERT INTO public.fax_jobs (physician_id, patient_id, recipient_name, recipient_fax, document_kind, subject, body_sha256)
         VALUES ($1, $2, 'Dr. Who', '4165550100', 'referral', 'Referral', $3)`,
        [userId, patientId, 'b'.repeat(64)],
      );

      // A task with history.
      await tx.query(
        `INSERT INTO public.tasks (id, physician_id, patient_id, title) VALUES ($1, $2, $3, 'Call back')`,
        [taskId, userId, patientId],
      );
      await tx.query(
        `INSERT INTO public.task_events (task_id, physician_id, action, from_status, to_status)
         VALUES ($1, $2, 'started', 'pending', 'in-progress')`,
        [taskId, userId],
      );
      await tx.query(
        `INSERT INTO public.prescriptions (physician_id, patient_id, patient_name, medication_name, dosage, frequency)
         VALUES ($1, $2, 'Chart Survives', 'Metformin', '500mg', 'BID')`,
        [userId, patientId],
      );
      await tx.query(
        `INSERT INTO public.encounter_recordings (physician_id, patient_id, appointment_id) VALUES ($1, $2, $3)`,
        [userId, patientId, appointmentId],
      );
      // Pilot records that used to survive deletion: a referral (its trigger
      // fills patient_name from the chart) and a pre-visit brief.
      await tx.query(
        `INSERT INTO public.referrals (physician_id, patient_id, patient_name, specialist_name, specialty, reason)
         VALUES ($1, $2, '', 'Dr. Synthetic', 'Cardiology', 'Synthetic referral reason')`,
        [userId, patientId],
      );
      await tx.query(
        `INSERT INTO public.appointment_briefs (appointment_id, patient_id, physician_id, brief)
         VALUES ($1, $2, $3, 'Synthetic pre-visit brief')`,
        [appointmentId, patientId, userId],
      );
    });

    return { ...acct, noteId, appointmentId, otherPatientId };
  }

  /** Rows still held, per table, for a physician: what a deletion should leave at zero. */
  async function remaining(userId: string): Promise<Record<string, number>> {
    const { ACCOUNT_DELETION_TABLES } = await import('./delete.js');
    const tables = [...ACCOUNT_DELETION_TABLES.filter((t) => t !== 'chat_messages' && t !== 'profiles'), 'note_supplements', 'note_revisions', 'form_drafts'];
    return db.withoutActor(async (tx) => {
      const out: Record<string, number> = {};
      for (const table of tables) {
        const column = ['note_supplements', 'form_drafts'].includes(table) ? 'physician_id' : 'physician_id';
        const patientScoped = table === 'patient_payments';
        const { rows } = patientScoped
          ? await tx.query<{ n: string }>(
              `SELECT count(*)::text AS n FROM public.patient_payments WHERE patient_id IN (SELECT id FROM public.patients WHERE physician_id = $1)`,
              [userId],
            )
          : await tx.query<{ n: string }>(`SELECT count(*)::text AS n FROM public."${table}" WHERE ${column} = $1`, [userId]);
        out[table] = Number(rows[0]!.n);
      }
      const users = await tx.query<{ n: string }>(`SELECT count(*)::text AS n FROM public.users WHERE id = $1`, [userId]);
      out.users = Number(users.rows[0]!.n);
      return out;
    });
  }

  it('deletes a clinician who has recorded vitals, signed notes, claims and tasks', async () => {
    const acct = await usedAccount();
    const before = await remaining(acct.userId);
    assert.ok(
      (before.vitals ?? 0) >= 2 && before.patient_notes === 1 && before.ohip_claims === 1 && before.tasks === 1,
      JSON.stringify(before),
    );

    const res = await deleteAccount(acct, { password: PASSWORD });
    const body = (await res.json()) as { success?: boolean; error?: string };
    assert.equal(res.status, 200, `deletion answered ${res.status}: ${body.error ?? ''}`);
    assert.equal(body.success, true);

    const after = await remaining(acct.userId);
    for (const [table, n] of Object.entries(after)) assert.equal(n, 0, `${table} still holds ${n} row(s)`);
  });

  it('leaves everything in place when it cannot finish', async () => {
    // A failure part-way must roll the whole thing back, not commit half of it.
    const acct = await usedAccount();
    // Something no step knows about that blocks the user row: a NO ACTION
    // reference to the account from another physician's chart.
    const other = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [other, `blocker-${other}@test.local`]);
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name, archived_at, archived_by, archive_reason)
         VALUES ($1, $2, 'Other', 'Clinic', now(), $3, 'test')`,
        [randomUUID(), other, acct.userId],
      );
    });

    const res = await deleteAccount(acct, { password: PASSWORD });
    assert.equal(res.status, 500);
    const after = await remaining(acct.userId);
    assert.equal(after.users, 1, 'the account was deleted although the operation failed');
    assert.equal(after.patients, 2, 'charts were deleted although the operation failed');
    assert.equal(after.vitals, 2);

    // Clean up the blocker so the fixture can go.
    await db.withoutActor(async (tx) => {
      await tx.query(`UPDATE public.patients SET archived_by = NULL WHERE physician_id = $1`, [other]);
    });
    assert.equal((await deleteAccount(acct, { password: PASSWORD })).status, 200);
    await db.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = $1`, [other]);
      await tx.query(`DELETE FROM public.users WHERE id = $1`, [other]);
    });
  });

  it('keeps the audit log', async () => {
    const acct = await usedAccount();
    const count = () =>
      db.withoutActor(async (tx) => {
        const { rows } = await tx.query<{ n: string }>(`SELECT count(*)::text AS n FROM public.audit_logs WHERE physician_id = $1`, [acct.userId]);
        return Number(rows[0]!.n);
      });
    const before = await count();
    assert.ok(before > 0, 'the fixture left no audit trail to keep');
    assert.equal((await deleteAccount(acct, { password: PASSWORD })).status, 200);
    assert.ok((await count()) >= before, 'audit rows were removed with the account');
  });

  describe('stored files', () => {
    const objects = new Map<string, string>();
    const listed: string[] = [];
    let store: Server;

    function serve(req: IncomingMessage, res: ServerResponse) {
      const url = new URL(req.url ?? '/', 'http://store');
      const key = decodeURIComponent(url.pathname.replace(/^\/[^/]+\/?/, ''));
      if (req.method === 'DELETE') {
        objects.delete(key);
        res.writeHead(204);
        return void res.end();
      }
      if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
        const prefix = url.searchParams.get('prefix') ?? '';
        listed.push(prefix);
        // Like S3, the token is a position in key order (start after this key),
        // not an offset: the caller deletes between pages.
        const after = url.searchParams.get('continuation-token') ?? '';
        const all = [...objects.keys()].filter((k) => k.startsWith(prefix) && k > after).sort();
        const page = all.slice(0, 2); // two per page, to prove paging
        const truncated = all.length > 2;
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        return void res.end(
          `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
            `<Name>b</Name><Prefix>${prefix}</Prefix><KeyCount>${page.length}</KeyCount><MaxKeys>2</MaxKeys>` +
            `<IsTruncated>${truncated}</IsTruncated>${truncated ? `<NextContinuationToken>${page[page.length - 1]}</NextContinuationToken>` : ''}` +
            page.map((k) => `<Contents><Key>${k}</Key><Size>1</Size></Contents>`).join('') +
            `</ListBucketResult>`,
        );
      }
      res.writeHead(404);
      res.end();
    }

    const saved = { S3_BUCKET: process.env.S3_BUCKET, S3_ENDPOINT: process.env.S3_ENDPOINT };

    before(async () => {
      store = createServer(serve);
      await new Promise<void>((r) => store.listen(0, '127.0.0.1', r));
      process.env.S3_ENDPOINT = `http://127.0.0.1:${(store.address() as { port: number }).port}`;
      process.env.S3_BUCKET = 'patient-documents';
      process.env.AWS_ACCESS_KEY_ID ??= 'test-access-key';
      process.env.AWS_SECRET_ACCESS_KEY ??= 'test-secret-key';
    });

    after(async () => {
      if (store) await new Promise<void>((r) => store.close(() => r()));
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });

    it('removes the clinician’s stored files and nobody else’s, and says so', async () => {
      const acct = await account();
      const bystander = randomUUID();
      objects.clear();
      listed.length = 0;
      for (let i = 0; i < 5; i++) objects.set(`${acct.userId}/${randomUUID()}.pdf`, 'x');
      objects.set(`${acct.userId}/audio/${randomUUID()}.wav`, 'x');
      objects.set(`${bystander}/${randomUUID()}.pdf`, 'keep me');
      // A look-alike prefix must not be swept up.
      objects.set(`${acct.userId}-other/${randomUUID()}.pdf`, 'keep me too');

      const res = await deleteAccount(acct, { password: PASSWORD });
      const body = (await res.json()) as { success: boolean; storageCleared: boolean | null; message: string };
      assert.equal(res.status, 200);
      assert.equal(body.storageCleared, true);
      assert.match(body.message, /stored files/);
      assert.deepEqual(
        [...objects.keys()].filter((k) => k.startsWith(`${acct.userId}/`)),
        [],
        'files were left in the bucket',
      );
      assert.equal([...objects.keys()].filter((k) => k.startsWith(bystander)).length, 1);
      assert.equal([...objects.keys()].filter((k) => k.startsWith(`${acct.userId}-other/`)).length, 1);
      assert.ok(listed.every((p) => p === `${acct.userId}/`), `listed ${listed.join(', ')}`);
    });

    it('reports honestly when the files could not be removed', async () => {
      const acct = await account();
      objects.clear();
      objects.set(`${acct.userId}/${randomUUID()}.pdf`, 'x');
      const broken = createServer((req, res) => {
        res.writeHead(500, { 'Content-Type': 'application/xml' });
        res.end('<Error><Code>InternalError</Code></Error>');
      });
      await new Promise<void>((r) => broken.listen(0, '127.0.0.1', r));
      const prior = process.env.S3_ENDPOINT;
      process.env.S3_ENDPOINT = `http://127.0.0.1:${(broken.address() as { port: number }).port}`;
      try {
        const res = await deleteAccount(acct, { password: PASSWORD });
        const body = (await res.json()) as { success: boolean; storageCleared: boolean | null; message: string };
        // The database deletion had already committed; the answer must not pretend otherwise.
        assert.equal(res.status, 200);
        assert.equal(await chartSurvives(acct), false);
        assert.equal(body.storageCleared, false);
        assert.match(body.message, /could not be removed/);
      } finally {
        process.env.S3_ENDPOINT = prior;
        await new Promise<void>((r) => broken.close(() => r()));
      }
    });

    it('skips the object store when the deployment has none', async () => {
      const acct = await account();
      const prior = process.env.S3_BUCKET;
      delete process.env.S3_BUCKET;
      listed.length = 0;
      try {
        const res = await deleteAccount(acct, { password: PASSWORD });
        const body = (await res.json()) as { storageCleared: boolean | null; message: string };
        assert.equal(res.status, 200);
        assert.equal(body.storageCleared, null);
        assert.doesNotMatch(body.message, /stored files were/);
        assert.equal(listed.length, 0, 'the store was contacted although none is configured');
      } finally {
        process.env.S3_BUCKET = prior;
      }
    });
  });
});
