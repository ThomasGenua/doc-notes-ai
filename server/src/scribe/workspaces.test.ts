import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

describe('saved visits under real RLS', { skip: !process.env.DATABASE_ADMIN_URL }, () => {
  let db: typeof import('../db.js');
  let action: typeof import('./workspaces.js').workspaceAction;
  const physicianId = randomUUID(), otherId = randomUUID(), patientId = randomUUID(), otherPatient = randomUUID();
  const actor = { userId: physicianId, email: `workspace-${physicianId}@test.local` };
  const other = { userId: otherId, email: `workspace-${otherId}@test.local` };
  const payload = { transcript: 'Patient reports cough.', note: 'Plan: review', aiDraft: 'Plan: original draft', turns: [{ speaker: 'other', text: 'Cough today', participant: 'Mother' }],
    preferences: { templateId: null, encounterLanguage: null, noteLanguage: null }, sections: [{ heading: 'Plan', role: 'plan' }],
    templateName: null, isDraft: false, lockedSections: ['Plan'], includedRecordingIds: [], review: null };
  let current: Record<string, unknown>;
  const sessionId = randomUUID(), newSession = randomUUID();
  const request = (extra: Record<string, unknown> = {}) => ({ patientId, sessionId, expectedVersion: current?.version ?? 0, id: current?.id, mutationId: randomUUID(), ...extra });
  before(async () => {
    db = await import('../db.js'); action = (await import('./workspaces.js')).workspaceAction;
    await db.withoutActor(async tx => {
      await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now()),($3,$4,now())', [physicianId,actor.email,otherId,other.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Workspace','Test'),($3,$4,'Other','Test')", [patientId,physicianId,otherPatient,otherId]);
    });
  });
  after(async () => {
    await db.withoutActor(async tx => {
      await tx.query("SELECT set_config('app.allow_destructive_purge','on',true)");
      await tx.query('DELETE FROM public.scribe_workspaces WHERE physician_id=ANY($1::uuid[])', [[physicianId,otherId]]);
      await tx.query('DELETE FROM public.note_revisions WHERE note_id IN (SELECT id FROM public.patient_notes WHERE physician_id=$1)', [physicianId]);
      await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.patients WHERE id=ANY($1::uuid[])', [[patientId,otherPatient]]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[physicianId,otherId]]);
    });
    await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  it('creates one durable row and replays the exact save without another version', async () => {
    const body = request({ payload });
    current = await action(actor, 'save', body);
    const replay = await action(actor, 'save', body);
    assert.equal(replay.version, current.version);
    assert.deepEqual(replay.payload, payload);
    await assert.rejects(action(actor, 'save', { ...body, payload: { ...payload, note: 'Other' } }), { status: 409 });
  });
  it('refuses another physician and mismatched appointments', async () => {
    await assert.rejects(action(other, 'load', { patientId }), { status: 404 });
    await assert.rejects(action(actor, 'save', request({ patientId: otherPatient, payload })), { status: 404 });
    await assert.rejects(action(actor, 'load', { patientId, appointmentId: randomUUID() }), { status: 403 });
    assert.equal((await db.withActor(other, tx => tx.query('SELECT id FROM public.scribe_workspaces WHERE id=$1', [current.id]))).rowCount, 0);
  });
  it('requires explicit takeover and rejects the old writer afterwards', async () => {
    await assert.rejects(action(actor, 'save', request({ sessionId: newSession, payload })), { status: 409 });
    await assert.rejects(action(actor, 'takeover', request({ sessionId: newSession })), { status: 400 });
    const oldVersion = current.version;
    current = await action(actor, 'takeover', request({ sessionId: newSession, confirmPatient: true }));
    assert.equal(current.owner_session, newSession);
    await assert.rejects(action(actor, 'save', request({ expectedVersion: oldVersion, payload })), { status: 409 });
    await assert.rejects(action(actor, 'save', request({ payload })), { status: 409 });
  });
  it('attaches and closes atomically, replaying a lost acknowledgement without duplicates', async () => {
    const note = { chief_complaint: 'Cough', notes: payload.note, diagnosis: null, treatment_plan: 'review', audio_path: null, audio_duration_seconds: null, sections: [{heading: 'Plan',text: 'review'}] };
    await assert.rejects(action(actor, 'attach', request({ sessionId: newSession, note: { ...note, notes: 'Not the saved version' } })), { status: 409 });
    const body = request({ sessionId: newSession, note });
    current = await action(actor, 'attach', body);
    const replay = await action(actor, 'attach', body);
    assert.equal(replay.note_id, current.note_id); assert.equal(replay.state, 'attached');
    const notes = await db.withActor(actor, tx => tx.query('SELECT id,transcript_turns,ai_draft,notes FROM public.patient_notes WHERE patient_id=$1', [patientId]));
    assert.equal(notes.rowCount, 1); assert.equal(notes.rows[0].transcript_turns[0].participant, 'Mother');
    assert.equal(notes.rows[0].ai_draft, payload.aiDraft); assert.equal(notes.rows[0].notes, payload.note);
    await assert.rejects(action(actor, 'save', request({ sessionId: newSession, payload })), { status: 409 });
  });
  it('allows a new visit without resurrecting the closed one', async () => {
    current = await action(actor, 'save', { patientId, sessionId, expectedVersion: 0, mutationId: randomUUID(), payload });
    assert.equal(current.state, 'active');
    current = await action(actor, 'discard', request());
    assert.deepEqual(current.payload, {});
  });
  it('isolates reusable phrases between physicians in the database', async () => {
    const phraseId = randomUUID();
    await db.withActor(actor, tx => tx.query('INSERT INTO public.scribe_phrases(id,physician_id,shortcut,body) VALUES($1,$2,$3,$4)', [phraseId, physicianId, '.followup', 'Follow up in {{interval}}.']));
    assert.equal((await db.withActor(other, tx => tx.query('SELECT id FROM public.scribe_phrases WHERE id=$1', [phraseId]))).rowCount, 0);
    assert.equal((await db.withActor(other, tx => tx.query('UPDATE public.scribe_phrases SET body=$2 WHERE id=$1', [phraseId, 'Changed']))).rowCount, 0);
    await assert.rejects(db.withActor(other, tx => tx.query('INSERT INTO public.scribe_phrases(physician_id,shortcut,body) VALUES($1,$2,$3)', [physicianId, '.forbidden', 'No access'])));
  });
});
