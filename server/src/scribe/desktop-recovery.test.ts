import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

describe('durable desktop imports under real RLS', { skip: !process.env.DATABASE_ADMIN_URL }, () => {
  let db: typeof import('../db.js'), action: typeof import('./workspaces.js').workspaceAction;
  const owner = randomUUID(), outsider = randomUUID(), patientId = randomUUID(), appointmentId = randomUUID();
  const actor = { userId: owner, email: `recovery-${owner}@test.local` }, other = { userId: outsider, email: `recovery-${outsider}@test.local` };
  const payload = { transcript: 'Reviewed synthetic recovery.', note: '', aiDraft: '', turns: [], preferences: { templateId: null, encounterLanguage: 'fr', noteLanguage: 'en' }, sections: [], templateName: null, isDraft: false, lockedSections: [], includedRecordingIds: [], review: null };
  const body = { patientId, appointmentId, createId: randomUUID(), recordingId: randomUUID(), sessionId: randomUUID(), mutationId: randomUUID(), expectedVersion: 0, payload };
  before(async () => {
    db = await import('../db.js'); action = (await import('./workspaces.js')).workspaceAction;
    await db.withoutActor(async tx => {
      await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now()),($3,$4,now())', [owner, actor.email, outsider, other.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Recovery')", [patientId, owner]);
      await tx.query("INSERT INTO public.appointments(id,physician_id,patient_id,patient_name,scheduled_at,appointment_type) VALUES($1,$2,$3,'Synthetic Recovery',now(),'telehealth')", [appointmentId, owner, patientId]);
    });
  });
  after(async () => {
    await db.withoutActor(async tx => {
      await tx.query("SELECT set_config('app.allow_destructive_purge','on',true)");
      await tx.query('DELETE FROM public.scribe_workspaces WHERE physician_id=$1', [owner]);
      await tx.query('DELETE FROM public.appointments WHERE id=$1', [appointmentId]);
      await tx.query('DELETE FROM public.patients WHERE id=$1', [patientId]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[owner, outsider]]);
    });
  });
  it('creates the original visit and its receipt atomically, including concurrent/lost-ack retries', async () => {
    assert.deepEqual(await action(actor, 'recovery-status', body), { imported: false, available: true });
    const results = await Promise.all([action(actor, 'recover', body), action(actor, 'recover', body)]);
    assert.equal(results[0].id, body.createId); assert.equal(results[1].version, results[0].version);
    assert.equal(results[0].payload.transcript, payload.transcript);
    assert.equal((await db.withActor(actor, tx => tx.query('SELECT * FROM public.desktop_recovery_imports WHERE recording_id=$1', [body.recordingId]))).rowCount, 1);
    assert.deepEqual(await action(actor, 'recovery-status', body), { imported: true, available: false });
  });
  it('cannot reuse a recording after restart for another visit, changed text or another session', async () => {
    await assert.rejects(action(actor, 'recover', { ...body, payload: { ...payload, transcript: 'Changed' } }), { status: 409 });
    await assert.rejects(action(actor, 'recover', { ...body, sessionId: randomUUID() }), { status: 409 });
    await assert.rejects(action(actor, 'recover', { ...body, createId: randomUUID(), appointmentId: null }), { status: 409 });
    await assert.rejects(action(actor, 'recover', { ...body, recordingId: randomUUID() }), { status: 409 });
  });
  it('enforces physician and appointment ownership, even for receipt reads', async () => {
    await assert.rejects(action(other, 'recovery-status', body), { status: 404 });
    await assert.rejects(action(other, 'recover', body), { status: 404 });
    await assert.rejects(action(actor, 'recover', { ...body, appointmentId: randomUUID() }), { status: 403 });
    assert.equal((await db.withActor(other, tx => tx.query('SELECT * FROM public.desktop_recovery_imports'))).rowCount, 0);
    await assert.rejects(db.withActor(other, tx => tx.query('INSERT INTO public.desktop_recovery_imports(physician_id,recording_id,workspace_id,payload_hash) VALUES($1,$2,$3,$4)', [outsider, randomUUID(), body.createId, 'a'.repeat(64)])));
  });
  it('keeps receipts after closure and never resurrects a completed visit', async () => {
    await action(actor, 'discard', { ...body, id: body.createId, expectedVersion: 1, mutationId: randomUUID() });
    await assert.rejects(action(actor, 'recover', body), { status: 409 });
    await assert.rejects(action(actor, 'recover', { ...body, recordingId: randomUUID(), expectedVersion: 2 }), { status: 409 });
    assert.deepEqual(await action(actor, 'recovery-status', body), { imported: true, available: false });
  });
  it('rolls back a refused import without leaving a receipt and refuses visit reassignment', async () => {
    const fresh = { ...body, appointmentId: null, createId: randomUUID(), recordingId: randomUUID(), mutationId: randomUUID() };
    await assert.rejects(action(actor, 'recover', { ...fresh, payload: { ...payload, note: 'Unreviewed note' } }), { status: 400 });
    assert.deepEqual(await action(actor, 'recovery-status', fresh), { imported: false, available: true });
    const saved = await action(actor, 'save', { ...fresh, payload: { ...payload, transcript: '' } });
    await assert.rejects(action(actor, 'recover', { ...fresh, appointmentId, id: saved.id, expectedVersion: saved.version }), { status: 404 });
    const recovered = await action(actor, 'recover', { ...fresh, id: saved.id, expectedVersion: saved.version, mutationId: randomUUID() });
    assert.equal(recovered.id, fresh.createId); assert.equal(recovered.version, 2);
  });
});
