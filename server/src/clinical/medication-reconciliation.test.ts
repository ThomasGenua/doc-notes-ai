import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { reconciliationInput } from './medication-reconciliation-input.js';

describe('reviewed medication input', () => {
  const input = () => ({ patientId: randomUUID(), requestId: randomUUID(), version: 'a'.repeat(64), medications: ['Synthetic 5 mg — once daily'], reviewed: true });
  it('requires explicit review and bounded complete entries, rejecting extra fields', () => {
    for (const change of [{ reviewed: false }, { medications: [''] }, { medications: ['  '] }, { medications: ['x\nsecret'] },
      { medications: ['x'.repeat(501)] }, { medications: Array(101).fill('x') }, { version: 'old' }, { patientId: 'other' }, { physician_id: randomUUID() }]) {
      assert.throws(() => reconciliationInput({ ...input(), ...change }), { status: 400 });
    }
  });
  it('preserves text exactly and permits an explicitly reviewed empty list', () => {
    const body = input(); assert.deepEqual(reconciliationInput(body).medications, body.medications);
    assert.deepEqual(reconciliationInput({ ...body, medications: [] }).medications, []);
  });
});

describe('atomic medication reconciliation with restricted Postgres', { skip: !process.env.DATABASE_URL }, () => {
  let db: typeof import('../db.js'), service: typeof import('./medication-reconciliation.js'), api: Server;
  const doctor = { userId: randomUUID(), email: `${randomUUID()}@test.local` };
  const outsider = { userId: randomUUID(), email: `${randomUUID()}@test.local` };
  const patient = randomUUID(), secondPatient = randomUUID(), rxId = randomUUID();
  let base = '', token = '';
  const read = () => service.readReconciliation(doctor, patient);
  const body = async () => ({ patientId: patient, requestId: randomUUID(), version: (await read()).version, medications: ['Synthetic 10 mg — daily — oral'], reviewed: true });
  const count = async () => Number((await db.withActor(doctor, tx => tx.query('SELECT count(*) FROM medication_reconciliations WHERE patient_id=$1', [patient]))).rows[0].count);
  before(async () => {
    db = await import('../db.js'); service = await import('./medication-reconciliation.js');
    await db.withoutActor(async tx => {
      for (const actor of [doctor, outsider]) await tx.query('INSERT INTO users(id,email,email_confirmed_at) VALUES($1,$2,now())', [actor.userId, actor.email]);
      for (const id of [patient, secondPatient]) await tx.query("INSERT INTO patients(id,physician_id,first_name,last_name,current_medications) VALUES($1,$2,'Synthetic','Review',ARRAY['Original 5 mg daily'])", [id, doctor.userId]);
      await tx.query("INSERT INTO prescriptions(id,physician_id,patient_id,patient_name,medication_name,dosage,frequency,instructions,status) VALUES($1,$2,$3,'Synthetic Review','Synthetic','5 mg','daily','oral','active')", [rxId, doctor.userId, patient]);
    });
    const { buildApp } = await import('../app.js'), { issueAccessToken } = await import('../auth/tokens.js');
    token = await issueAccessToken(doctor); api = createServer(buildApp());
    await new Promise<void>(resolve => api.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });
  after(async () => {
    if (api) await new Promise<void>(resolve => api.close(() => resolve()));
    if (!db) return;
    await db.withoutActor(async tx => {
      await tx.query("SET LOCAL app.allow_destructive_purge='on'");
      await tx.query('DELETE FROM medication_reconciliations WHERE physician_id=$1', [doctor.userId]);
      await tx.query('DELETE FROM prescriptions WHERE physician_id=$1', [doctor.userId]);
      await tx.query('DELETE FROM patients WHERE physician_id=$1', [doctor.userId]);
      await tx.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [[doctor.userId, outsider.userId]]);
    });
    await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  it('runs without superuser or BYPASSRLS and does not expose other owners or archived patients', async () => {
    const role = (await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
    assert.equal(role.rolsuper, false); assert.equal(role.rolbypassrls, false);
    await assert.rejects(service.readReconciliation(outsider, patient), { status: 404 });
    await assert.rejects(service.saveReconciliation(outsider, await body()), { status: 404 });
    await db.withoutActor(tx => tx.query('UPDATE patients SET archived_at=now() WHERE id=$1', [secondPatient]));
    await assert.rejects(service.readReconciliation(doctor, secondPatient), { status: 404 });
    await db.withoutActor(tx => tx.query('UPDATE patients SET archived_at=NULL WHERE id=$1', [secondPatient]));
  });
  it('commits one history row and the full medication text on simultaneous/retried requests', async () => {
    const input = await body(), beforeCount = await count();
    const results = await Promise.all([service.saveReconciliation(doctor, input), service.saveReconciliation(doctor, input)]);
    assert.deepEqual(results.map(result => result.replayed).sort(), [false, true]);
    assert.equal(await count(), beforeCount + 1);
    assert.deepEqual((await read()).medications, input.medications);
    const snapshot = (await db.withActor(doctor, tx => tx.query('SELECT snapshot FROM medication_reconciliations WHERE id=$1', [input.requestId]))).rows[0].snapshot;
    assert.deepEqual(snapshot.after, input.medications); assert.equal(snapshot.prescriptions[0].instructions, 'oral');
    await assert.rejects(service.saveReconciliation(doctor, { ...input, medications: ['Changed'] }), { status: 409 });
    await db.withActor(doctor, tx => tx.query("UPDATE patients SET current_medications=ARRAY['Newer edit'] WHERE id=$1", [patient]));
    assert.equal((await service.saveReconciliation(doctor, input)).replayed, true);
    assert.deepEqual((await read()).medications, ['Newer edit']);
  });
  it('rejects a changed chart or prescription without saving history', async () => {
    let input = await body(); const beforeCount = await count();
    await db.withActor(doctor, tx => tx.query("UPDATE patients SET current_medications=ARRAY['Concurrent edit'] WHERE id=$1", [patient]));
    await assert.rejects(service.saveReconciliation(doctor, input), { code: 'reconciliation_stale' });
    input = await body();
    await db.withoutActor(tx => tx.query("UPDATE prescriptions SET dosage='7 mg' WHERE id=$1", [rxId]));
    await assert.rejects(service.saveReconciliation(doctor, input), { code: 'reconciliation_stale' });
    assert.equal(await count(), beforeCount);
  });
  it('rolls back the chart update when the history insert fails', async () => {
    const input = await body(), beforeChart = (await read()).medications, beforeCount = await count();
    await db.withActor(doctor, tx => tx.query('INSERT INTO medication_reconciliations(id,physician_id,patient_id,reconciled_by) VALUES($1,$2,$3,$2)', [input.requestId, doctor.userId, secondPatient]));
    await assert.rejects(service.saveReconciliation(doctor, input));
    assert.deepEqual((await read()).medications, beforeChart); assert.equal(await count(), beforeCount);
  });
  it('requires authentication, disables caching, and blocks generic history mutation', async () => {
    const request = (path: string, method = 'POST', payload: unknown = {}) => fetch(base + path, { method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const unauthorized = await fetch(base + '/clinical/medication-reconciliation/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ patientId: patient }) });
    assert.equal(unauthorized.status, 401);
    const result = await request('/clinical/medication-reconciliation/read', 'POST', { patientId: patient });
    assert.equal(result.status, 200); assert.equal(result.headers.get('cache-control'), 'no-store');
    for (const method of ['POST', 'PATCH', 'DELETE']) assert.equal((await request('/data/medication_reconciliations', method, { id: randomUUID() })).status, 403);
    const input = { ...await body(), medications: [] };
    assert.equal((await request('/clinical/medication-reconciliation/save', 'POST', input)).status, 200);
    assert.deepEqual((await read()).medications, []);
  });
});
