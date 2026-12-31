import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Recording a refill is one narrow write: it decrements the effective remaining
 * count, stamps the last refill date and appends private history. It never
 * edits the issued order and does not need (or add) an UPDATE policy on
 * public.prescriptions. Synthetic records only.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

interface Snapshot { prescriptionId: string; patientId: string; name: string; dosage: string; frequency: string; event: string | null; remaining: number; lastRefillDate: string | null }

describe('prescription refill recording', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let issueAccessToken: typeof import('../auth/tokens.js').issueAccessToken;

  const physician = randomUUID();
  const otherPhysician = randomUUID();
  const chart = randomUUID();
  const archivedChart = randomUUID();
  const email = `refill-${physician}@test.local`;
  const actor = () => ({ userId: physician, email });
  let token = '';
  let otherToken = '';

  const addr = (s: Server) => `http://127.0.0.1:${(s.address() as { port: number }).port}`;

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    ({ issueAccessToken } = await import('../auth/tokens.js'));
    await db.withoutActor(async (tx) => {
      for (const [id, tag] of [[physician, 'refill'], [otherPhysician, 'refill-other']] as const) {
        await tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [id, `${tag}-${id}@test.local`]);
      }
      await tx.query(`INSERT INTO public.profiles (user_id, full_name) VALUES ($1, 'Dr. Test Physician')`, [physician]);
      await tx.query(`INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'Refill', 'Chart')`, [chart, physician]);
      await tx.query(`INSERT INTO public.patients (id, physician_id, first_name, last_name, archived_at) VALUES ($1, $2, 'Refill', 'Archived', now())`, [archivedChart, physician]);
    });
    token = await issueAccessToken({ userId: physician, email });
    otherToken = await issueAccessToken({ userId: otherPhysician, email: `refill-other-${otherPhysician}@test.local` });
    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = addr(api);
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      const ids = [[physician, otherPhysician]];
      await tx.query(`DELETE FROM public.prescriptions WHERE physician_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.profiles WHERE user_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, ids);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  const post = (path: string, body: unknown, bearer = token) => fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  async function newPrescription(opts: { refills?: number; status?: string } = {}) {
    const id = randomUUID();
    await db.withoutActor((tx) => tx.query(
      `INSERT INTO public.prescriptions (id, physician_id, patient_id, patient_name, medication_name, dosage, frequency, refills, status, created_at)
       VALUES ($1, $2, $3, 'Refill Chart', 'Fixture drug', '1 unit', 'daily', $4, $5, now() - interval '1 day')`,
      [id, physician, chart, opts.refills ?? 3, opts.status ?? 'active']));
    return id;
  }

  const read = (prescriptionId: string, patientId = chart, bearer = token) =>
    post('/clinical/prescriptions/refill/read', { prescriptionId, patientId }, bearer);

  const record = (prescriptionId: string, body: Record<string, unknown>, patientId = chart, bearer = token) =>
    post('/clinical/prescriptions/refill', { patientId, prescriptionId, confirmed: true, ...body }, bearer);

  const snapshot = async (prescriptionId: string) => (await (await read(prescriptionId)).json()) as Snapshot;

  it('reads a fresh prescription with the written refills and no recorded refill', async () => {
    const rx = await newPrescription({ refills: 3 });
    const res = await read(rx);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { prescriptionId: rx, patientId: chart, name: 'Fixture drug', dosage: '1 unit', frequency: 'daily', event: null, remaining: 3, lastRefillDate: null });
  });

  it('records one refill: decrements the count, stamps the date, appends history and an audit row', async () => {
    const rx = await newPrescription({ refills: 3 });
    const res = await record(rx, { expectedEvent: null, expectedRemaining: 3 });
    assert.equal(res.status, 201);
    assert.deepEqual(await res.json(), { saved: true });
    const after = await snapshot(rx);
    assert.equal(after.remaining, 2);
    assert.ok(after.event);
    assert.ok(after.lastRefillDate);
    const row = (await db.withoutActor((tx) => tx.query('SELECT medication_name, dosage, frequency, refills, refills_remaining, last_refill_date, status FROM public.prescriptions WHERE id=$1', [rx]))).rows[0];
    assert.equal(row.refills_remaining, 2);
    assert.equal(row.refills, 3);
    assert.equal(row.medication_name, 'Fixture drug');
    assert.equal(row.dosage, '1 unit');
    assert.equal(row.frequency, 'daily');
    assert.equal(row.status, 'active');
    assert.ok(row.last_refill_date);
    const history = (await db.withActor(actor(), (tx) => tx.query('SELECT old_remaining, new_remaining, recorded_by, patient_id FROM private.prescription_refill_history WHERE prescription_id=$1', [rx]))).rows;
    assert.equal(history.length, 1);
    assert.deepEqual(history[0], { old_remaining: 3, new_remaining: 2, recorded_by: physician, patient_id: chart });
    const audit = (await db.withoutActor((tx) => tx.query("SELECT COUNT(*)::int AS n FROM public.audit_logs WHERE action='prescription_refill_recorded' AND record_id=$1", [rx]))).rows[0];
    assert.equal(audit.n, 1);
  });

  it('refuses a replay and a stale view without changing anything', async () => {
    const rx = await newPrescription({ refills: 3 });
    assert.equal((await record(rx, { expectedEvent: null, expectedRemaining: 3 })).status, 201);
    const after = await snapshot(rx);
    assert.equal((await record(rx, { expectedEvent: null, expectedRemaining: 3 })).status, 409);
    assert.equal((await record(rx, { expectedEvent: after.event, expectedRemaining: 1 })).status, 409);
    assert.equal((await record(rx, { expectedEvent: randomUUID(), expectedRemaining: 2 })).status, 409);
    const row = (await db.withoutActor((tx) => tx.query('SELECT refills_remaining FROM public.prescriptions WHERE id=$1', [rx]))).rows[0];
    assert.equal(row.refills_remaining, 2);
    const count = (await db.withoutActor((tx) => tx.query('SELECT COUNT(*)::int AS n FROM private.prescription_refill_history WHERE prescription_id=$1', [rx]))).rows[0];
    assert.equal(count.n, 1);
  });

  it('stops at zero remaining and refuses a record at zero', async () => {
    const rx = await newPrescription({ refills: 1 });
    assert.equal((await record(rx, { expectedEvent: null, expectedRemaining: 1 })).status, 201);
    const after = await snapshot(rx);
    assert.equal(after.remaining, 0);
    assert.equal((await record(rx, { expectedEvent: after.event, expectedRemaining: 0 })).status, 409);
    const row = (await db.withoutActor((tx) => tx.query('SELECT refills_remaining FROM public.prescriptions WHERE id=$1', [rx]))).rows[0];
    assert.equal(row.refills_remaining, 0);
  });

  it('does not reach across physicians, archived charts, inactive prescriptions or a wrong chart', async () => {
    const rx = await newPrescription({ refills: 3 });
    assert.equal((await read(rx, chart, otherToken)).status, 404);
    assert.equal((await record(rx, { expectedEvent: null, expectedRemaining: 3 }, chart, otherToken)).status, 409);
    assert.equal((await read(rx, archivedChart)).status, 404);
    assert.equal((await record(rx, { expectedEvent: null, expectedRemaining: 3 }, archivedChart)).status, 409);
    const discontinued = await newPrescription({ refills: 3, status: 'discontinued' });
    assert.equal((await read(discontinued)).status, 404);
    assert.equal((await record(discontinued, { expectedEvent: null, expectedRemaining: 3 })).status, 409);
    assert.equal((await read(randomUUID())).status, 404);
    assert.equal((await record(randomUUID(), { expectedEvent: null, expectedRemaining: 3 })).status, 409);
    const row = (await db.withoutActor((tx) => tx.query('SELECT refills_remaining, last_refill_date FROM public.prescriptions WHERE id=$1', [rx]))).rows[0];
    assert.equal(row.refills_remaining, 0);
    assert.equal(row.last_refill_date, null);
  });

  it('serializes direct calls to the database function and keeps the ledger private', async () => {
    const rx = await newPrescription({ refills: 3 });
    const call = (owner: ReturnType<typeof actor>, values: unknown[]) => db.withActor(owner, async (tx) =>
      (await tx.query('SELECT private.record_refill($1,$2,$3,$4) AS ok', values)).rows[0].ok as boolean);
    const args = [rx, chart, null, 3];
    assert.equal(await call({ ...actor(), userId: randomUUID() }, args), false);
    assert.equal(await call(actor(), [rx, archivedChart, null, 3]), false);
    assert.deepEqual((await Promise.all([call(actor(), args), call(actor(), args)])).sort(), [false, true]);
    const history = await db.withActor(actor(), (tx) => tx.query('SELECT id FROM private.prescription_refill_history WHERE prescription_id=$1', [rx]));
    assert.equal(history.rowCount, 1);
    await assert.rejects(db.withActor(actor(), (tx) => tx.query('DELETE FROM private.prescription_refill_history WHERE prescription_id=$1', [rx])), { code: '42501' });
    const otherView = await db.withActor({ userId: otherPhysician, email: `refill-other-${otherPhysician}@test.local` }, (tx) => tx.query('SELECT id FROM private.prescription_refill_history WHERE prescription_id=$1', [rx]));
    assert.equal(otherView.rowCount, 0);
  });

  it('leaves public.prescriptions without a physician UPDATE policy and refuses a negative count', async () => {
    const rx = await newPrescription({ refills: 3 });
    const policies = (await db.withoutActor((tx) => tx.query("SELECT qual FROM pg_policies WHERE schemaname='public' AND tablename='prescriptions' AND cmd='UPDATE'"))).rows as Array<{ qual: string | null }>;
    assert.equal(policies.some((p) => (p.qual ?? '').includes('auth.uid() = physician_id')), false);
    await assert.rejects(db.withoutActor((tx) => tx.query('UPDATE public.prescriptions SET refills_remaining = -1 WHERE id=$1', [rx])), { code: '23514' });
  });
});
