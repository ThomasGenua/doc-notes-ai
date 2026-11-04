import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL);
interface Row {
  row_number: number;
  external_id: string;
  patient_id: string;
  patient_name: string;
  scheduled_at: string;
  duration_minutes: string;
  appointment_type: string;
  notes: string;
  reviewed_unlinked?: boolean;
}
interface Result { row_number: number; status: string; message: string; appointment_id: string | null }

describe('reviewed appointment import under RLS', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const physicianId = randomUUID(), otherPhysicianId = randomUUID();
  const patientId = randomUUID(), otherPatientId = randomUUID();
  const actor = { userId: physicianId, email: 'appointment-import@test.local' };
  const row = (overrides: Partial<Row> = {}): Row => ({
    row_number: 2, external_id: randomUUID(), patient_id: patientId,
    patient_name: 'Synthetic Import', scheduled_at: '2027-01-04T09:00:00-05:00',
    duration_minutes: '30', appointment_type: 'follow-up', notes: '', ...overrides,
  });
  async function review(rows: Row[], confirm = false, zone = 'America/Toronto') {
    const result = await db.withActor(actor, tx => tx.query<{ result: Result[] }>(
      'SELECT public.review_appointment_import($1::jsonb, $2, $3) AS result',
      [JSON.stringify(rows), zone, confirm],
    ));
    return result.rows[0]!.result;
  }
  async function countAppointments() {
    const result = await db.withActor(actor, tx => tx.query<{ count: string }>(
      'SELECT count(*) FROM public.appointments WHERE physician_id = $1', [physicianId],
    ));
    return Number(result.rows[0]!.count);
  }

  before(async () => {
    db = await import('../db.js');
    await db.withoutActor(async tx => {
      for (const id of [physicianId, otherPhysicianId]) {
        await tx.query('INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())',
          [id, `import-${id}@test.local`]);
        await tx.query("INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status) VALUES ($1, 'pro_monthly', 'active')", [id]);
      }
      await tx.query(`INSERT INTO public.patients (id, physician_id, first_name, last_name)
        VALUES ($1, $2, 'Synthetic', 'Import'), ($3, $4, 'Other', 'Patient')`,
      [patientId, physicianId, otherPatientId, otherPhysicianId]);
    });
  });
  after(async () => {
    await db.withoutActor(async tx => {
      await tx.query("SELECT set_config('app.allow_destructive_purge', 'on', true)");
      await tx.query('DELETE FROM public.appointments WHERE physician_id IN ($1, $2)', [physicianId, otherPhysicianId]);
      await tx.query('DELETE FROM public.patients WHERE physician_id IN ($1, $2)', [physicianId, otherPhysicianId]);
      await tx.query('DELETE FROM public.users WHERE id IN ($1, $2)', [physicianId, otherPhysicianId]);
    });
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });

  it('previews without persisting appointments or creating patients', async () => {
    const before = await countAppointments();
    const result = await review([row()]);
    assert.equal(result[0]!.status, 'ready');
    assert.equal(await countAppointments(), before);
    const patients = await db.withActor(actor, tx => tx.query<{ count: string }>(
      'SELECT count(*) FROM public.patients WHERE physician_id = $1', [physicianId],
    ));
    assert.equal(Number(patients.rows[0]!.count), 1);
  });

  it('requires explicit unlinked review and persists no name-based patient association', async () => {
    const unlinked = row({ patient_id: '', scheduled_at: '2027-01-04T10:00:00-05:00' });
    assert.equal((await review([unlinked]))[0]!.status, 'ready');
    assert.equal((await review([unlinked], true))[0]!.status, 'error');
    const result = await review([{ ...unlinked, reviewed_unlinked: true }], true);
    assert.equal(result[0]!.status, 'imported');
    const saved = await db.withActor(actor, tx => tx.query<{ patient_id: string | null; status: string; overlap_override: boolean }>(
      'SELECT patient_id, status, overlap_override FROM public.appointments WHERE id = $1', [result[0]!.appointment_id],
    ));
    assert.equal(saved.rows[0]!.patient_id, null);
    assert.equal(saved.rows[0]!.status, 'scheduled');
    assert.equal(saved.rows[0]!.overlap_override, false);
  });

  it('refuses inaccessible, invalid or mismatched patient IDs without falling back to names', async () => {
    for (const candidate of [
      row({ patient_id: otherPatientId, patient_name: 'Other Patient' }),
      row({ patient_id: randomUUID() }),
      row({ patient_id: 'a patient name' }),
      row({ patient_name: 'Wrong Person' }),
    ]) {
      assert.equal((await review([candidate], true))[0]!.status, 'error');
    }
  });

  it('revalidates changed patient identity at confirmation', async () => {
    const candidate = row({ scheduled_at: '2027-01-04T11:00:00-05:00' });
    assert.equal((await review([candidate]))[0]!.status, 'ready');
    await db.withoutActor(tx => tx.query("UPDATE public.patients SET last_name = 'Changed' WHERE id = $1", [patientId]));
    try { assert.equal((await review([candidate], true))[0]!.status, 'error'); }
    finally { await db.withoutActor(tx => tx.query("UPDATE public.patients SET last_name = 'Import' WHERE id = $1", [patientId])); }
  });

  it('refuses archived charts at preview and confirmation and never redirects merged-away IDs', async () => {
    const candidate = row({ scheduled_at: '2027-01-04T12:00:00-05:00' });
    assert.equal((await review([candidate]))[0]!.status, 'ready');
    await db.withActor(actor, tx => tx.query(
      'SELECT public.archive_patients($1::uuid[], $2)', [[patientId], 'Synthetic archive test'],
    ));
    try {
      assert.equal((await review([candidate]))[0]!.status, 'error');
      assert.equal((await review([candidate], true))[0]!.status, 'error');
    } finally { await db.withActor(actor, tx => tx.query('SELECT public.reactivate_patient($1)', [patientId])); }
    const duplicateId = randomUUID();
    await db.withActor(actor, tx => tx.query(
      "INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'Synthetic', 'Import')",
      [duplicateId, physicianId],
    ));
    await db.withActor(actor, tx => tx.query('SELECT public.merge_patients($1, $2)', [patientId, duplicateId]));
    const result = await review([{ ...candidate, patient_id: duplicateId }], true);
    assert.equal(result[0]!.status, 'error');
    assert.match(result[0]!.message, /active patient records/);
  });

  it('is idempotent on retries and concurrent confirmations and rejects changed source data', async () => {
    const candidate = row({ scheduled_at: '2027-01-05T09:00:00-05:00' });
    const before = await countAppointments();
    const results = await Promise.all([review([candidate], true), review([candidate], true)]);
    assert.deepEqual(results.map(result => result[0]!.status).sort(), ['duplicate', 'imported']);
    assert.equal(await countAppointments(), before + 1);
    const duplicate = (await review([candidate], true))[0]!;
    assert.equal(duplicate.status, 'duplicate');
    assert.equal((await review([{ ...candidate, notes: 'changed' }], true))[0]!.status, 'error');
    await db.withActor(actor, tx => tx.query(
      "UPDATE public.appointments SET scheduled_at = '2027-01-05T15:00:00Z' WHERE id = $1", [duplicate.appointment_id],
    ));
    assert.equal((await review([candidate], true))[0]!.status, 'duplicate');
    assert.equal(await countAppointments(), before + 1);
  });

  it('detects an existing manually booked exact duplicate', async () => {
    const candidate = row({ scheduled_at: '2027-01-06T09:00:00-05:00' });
    await db.withActor(actor, tx => tx.query(
      `INSERT INTO public.appointments (physician_id, patient_id, patient_name, scheduled_at, duration_minutes, appointment_type)
       VALUES ($1, $2, 'Synthetic Import', $3, 30, 'follow-up')`,
      [physicianId, patientId, candidate.scheduled_at],
    ));
    assert.equal((await review([candidate], true))[0]!.status, 'duplicate');
  });

  it('refuses all selected inserts if any row fails and reports overlaps against earlier rows', async () => {
    const before = await countAppointments();
    const first = row({ scheduled_at: '2027-01-07T09:00:00-05:00' });
    const second = row({ row_number: 3, scheduled_at: '2027-01-07T09:15:00-05:00' });
    const result = await review([first, second], true);
    assert.equal(result[0]!.status, 'ready');
    assert.equal(result[1]!.status, 'error');
    assert.match(result[1]!.message, /earlier row/);
    assert.equal(await countAppointments(), before);
    const repeatedId = await review([first, { ...second, external_id: first.external_id }], true);
    assert.match(repeatedId[1]!.message, /Repeated external_id/);
  });

  it('detects a booking added after preview and refuses overlaps without override', async () => {
    const candidate = row({ scheduled_at: '2027-01-08T09:00:00-05:00' });
    assert.equal((await review([candidate]))[0]!.status, 'ready');
    await review([row({ scheduled_at: '2027-01-08T09:15:00-05:00' })], true);
    const result = (await review([candidate], true))[0]!;
    assert.equal(result.status, 'error');
    assert.match(result.message, /Overlaps an existing/);
  });

  it('validates timestamp offsets and nonexistent DST times at the database boundary', async () => {
    for (const scheduled_at of [
      '2027-03-14T02:30:00-05:00', '2027-07-04T09:00:00-05:00',
      '2027-02-30T09:00:00-05:00', '2027-01-04T09:00:00',
      '2027-01-04T09:00:00+99:00',
    ]) {
      assert.equal((await review([row({ scheduled_at })]))[0]!.status, 'error', scheduled_at);
    }
    for (const offset of ['-04:00', '-05:00']) {
      assert.equal((await review([row({ scheduled_at: `2027-11-07T01:30:00${offset}` })]))[0]!.status, 'ready');
    }
    await assert.rejects(review([row()], false, 'America/Vancouver'), /timezone differs/);
  });

  it('enforces row limits, documented types and durations even when the browser is bypassed', async () => {
    await assert.rejects(review([]), /1-100/);
    await assert.rejects(review(Array.from({ length: 101 }, (_, i) => row({ row_number: i + 2 }))), /1-100/);
    for (const change of [{ duration_minutes: '0' }, { appointment_type: 'unknown' }, { notes: 'x'.repeat(2001) }]) {
      assert.equal((await review([row(change)]))[0]!.status, 'error');
    }
  });

  it('records ordinary appointment history and never changes another physician book', async () => {
    const imported = (await review([row({ scheduled_at: '2027-01-09T09:00:00-05:00' })], true))[0]!;
    const events = await db.withActor(actor, tx => tx.query<{ event_type: string }>(
      'SELECT event_type FROM public.appointment_events WHERE appointment_id = $1', [imported.appointment_id],
    ));
    assert.equal(events.rows[0]!.event_type, 'created');
    const other = await db.withActor({ userId: otherPhysicianId, email: 'other@test.local' }, tx => tx.query(
      'SELECT id FROM public.appointments WHERE id = $1', [imported.appointment_id],
    ));
    assert.equal(other.rowCount, 0);
  });

  it('exposes an authenticated read-only preview and explicit atomic confirmation through the API', async () => {
    const { buildApp } = await import('../app.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    const token = await issueAccessToken(actor);
    const server = createServer(buildApp());
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/rpc/review_appointment_import`;
    const candidate = row({ scheduled_at: '2027-01-10T09:00:00-05:00' });
    const body = { p_rows: JSON.stringify([candidate]), p_time_zone: 'America/Toronto', p_confirm: false };
    try {
      const unauthorized = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal(unauthorized.status, 401);
      const before = await countAppointments();
      const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
      const preview = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
      assert.equal(preview.status, 200);
      assert.equal(((await preview.json()) as Result[])[0]!.status, 'ready');
      assert.equal(await countAppointments(), before);
      const confirmed = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...body, p_confirm: true }) });
      assert.equal(confirmed.status, 200);
      assert.equal(((await confirmed.json()) as Result[])[0]!.status, 'imported');
      assert.equal(await countAppointments(), before + 1);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  });
});
