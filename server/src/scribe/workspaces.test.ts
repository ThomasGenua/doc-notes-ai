import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { workspaceFailure } from './failure.js';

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
    const fork={changes:[{index:0,speaker:'patient'}],edited:'A revised paragraph. An unrelated manual edit.'};
    current=await action(actor,'save',request({sessionId:newSession,payload:{...payload,speakerFork:fork}}));
    const resumed=await action(actor,'load',{patientId});
    assert.deepEqual(resumed.payload.speakerFork,fork);assert.equal(resumed.payload.note,payload.note);
    await assert.rejects(action(actor,'attach',request({sessionId:newSession,note})),{status:409});
    await assert.rejects(action(actor,'save',request({sessionId:newSession,payload})),{status:409});
    current=await action(actor,'save',request({sessionId:newSession,payload:{...payload,speakerFork:null}}));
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
  it('restores a problem agenda and attaches every explicit role with the reviewed body', async () => {
    const sections = [
      { heading: 'P1 — Cough — History', role: 'subjective', text: 'Reported cough.' },
      { heading: 'P1 — Cough — Assessment', role: 'assessment', text: 'Clinician impression.' },
      { heading: 'P1 — Cough — Plan', role: 'plan', text: 'Reviewed action.' },
      { heading: 'P1 — Cough — Follow-up', role: 'plan', text: 'Reviewed timing.' },
    ];
    const text = sections.map(section => `${section.heading}:\n${section.text}`).join('\n\n');
    const savedPayload = { ...payload, note: text, sections, problemVisit: ['Cough'], templateName: 'Per-problem visit', lockedSections: [sections[1]!.heading] };
    const saved = await action(actor, 'save', { patientId, sessionId, expectedVersion: 0, mutationId: randomUUID(), payload: savedPayload });
    const loaded = await action(actor, 'load', { patientId });
    assert.deepEqual(loaded.payload.problemVisit, ['Cough']);
    assert.deepEqual(loaded.payload.lockedSections, [sections[1]!.heading]);
    const attached = await action(actor, 'attach', { patientId, id: saved.id, sessionId, expectedVersion: saved.version, mutationId: randomUUID(),
      note: { chief_complaint: 'Cough', notes: text, diagnosis: 'Clinician impression.', treatment_plan: 'Reviewed action. Reviewed timing.',
        sections, audio_path: null, audio_duration_seconds: null } });
    const row = (await db.withActor(actor, tx => tx.query('SELECT sections,notes,template_name FROM public.patient_notes WHERE id=$1', [attached.note_id]))).rows[0];
    assert.deepEqual(row.sections, sections); assert.equal(row.notes, text); assert.equal(row.template_name, 'Per-problem visit');
  });
});

describe('closed visits, deletion and recordings under real RLS', { skip: !process.env.DATABASE_ADMIN_URL }, () => {
  let db: typeof import('../db.js');
  let action: typeof import('./workspaces.js').workspaceAction;
  const physicianId = randomUUID(), patientId = randomUUID(), otherPatient = randomUUID(), appointmentId = randomUUID();
  const actor = { userId: physicianId, email: `workspace-b-${physicianId}@test.local` };
  const base = { transcript: 'Patient reports cough.', note: 'Plan: review', aiDraft: 'Plan: draft', turns: [],
    preferences: { templateId: null, encounterLanguage: null, noteLanguage: null }, sections: [{ heading: 'Plan', role: 'plan' }],
    templateName: null, isDraft: false, lockedSections: [], includedRecordingIds: [] as string[], review: null };
  const note = { chief_complaint: 'Cough', notes: base.note, diagnosis: null, treatment_plan: 'review', audio_path: null, audio_duration_seconds: null, sections: null };
  const session = randomUUID();
  const scope = (extra: Record<string, unknown> = {}) => ({ patientId, ...extra });
  /** Saves then attaches one visit, returning the closed row. */
  async function attachVisit(extra: Record<string, unknown> = {}, payload: Record<string, unknown> = base) {
    const saved = await action(actor, 'save', { ...scope(extra), sessionId: session, expectedVersion: 0, mutationId: randomUUID(), payload });
    return action(actor, 'attach', { ...scope(extra), id: saved.id, sessionId: session, expectedVersion: saved.version, mutationId: randomUUID(), note });
  }
  const openRecording = async (segments: number, forPatient = patientId) => {
    const id = randomUUID();
    await db.withoutActor(tx => tx.query(
      `INSERT INTO public.encounter_recordings(id,physician_id,patient_id,segment_keys) VALUES($1,$2,$3,$4)`,
      [id, physicianId, forPatient, Array.from({ length: segments }, (_, i) => `${physicianId}/${id}-${i}.wav`)]));
    return id;
  };
  const recordingStatus = async (id: string) => (await db.withoutActor(tx => tx.query('SELECT status FROM public.encounter_recordings WHERE id=$1', [id]))).rows[0].status;

  before(async () => {
    db = await import('../db.js'); action = (await import('./workspaces.js')).workspaceAction;
    await db.withoutActor(async tx => {
      await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [physicianId, actor.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Closed','Visit'),($3,$2,'Other','Chart')", [patientId, physicianId, otherPatient]);
      await tx.query("INSERT INTO public.appointments(id,physician_id,patient_id,patient_name,scheduled_at,status) VALUES($1,$2,$3,'Closed Visit',now(),'scheduled')", [appointmentId, physicianId, patientId]);
      await tx.query("UPDATE public.appointments SET status='checked-in' WHERE id=$1", [appointmentId]);
    });
  });
  after(async () => {
    await db.withoutActor(async tx => {
      await tx.query("SELECT set_config('app.allow_destructive_purge','on',true)");
      await tx.query('DELETE FROM public.encounter_recordings WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.scribe_workspaces WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.note_revisions WHERE note_id IN (SELECT id FROM public.patient_notes WHERE physician_id=$1)', [physicianId]);
      await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.appointments WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.users WHERE id=$1', [physicianId]);
    });
  });

  it('lets an unsigned note attached from the scribe be deleted, and keeps the tombstone', async () => {
    const closed = await attachVisit();
    assert.ok(closed.note_id);
    const deleted = await db.withActor(actor, tx => tx.query('DELETE FROM public.patient_notes WHERE id=$1', [closed.note_id]));
    assert.equal(deleted.rowCount, 1);
    const row = (await db.withActor(actor, tx => tx.query('SELECT state, note_id FROM public.scribe_workspaces WHERE id=$1', [closed.id]))).rows[0];
    assert.deepEqual({ state: row.state, note_id: row.note_id }, { state: 'attached', note_id: null });
    // Nothing to open any more, and the closed visit is not resurrected as an editor.
    assert.equal(await action(actor, 'load', scope()), null);
  });

  it('still refuses to delete a signed note that came from the scribe', async () => {
    const closed = await attachVisit();
    await db.withActor(actor, tx => tx.query(`UPDATE public.patient_notes SET status='approved' WHERE id=$1`, [closed.note_id]));
    await assert.rejects(db.withActor(actor, tx => tx.query('DELETE FROM public.patient_notes WHERE id=$1', [closed.note_id])));
    assert.equal((await db.withActor(actor, tx => tx.query('SELECT 1 FROM public.patient_notes WHERE id=$1', [closed.note_id]))).rowCount, 1);
    assert.equal((await db.withActor(actor, tx => tx.query('SELECT note_id FROM public.scribe_workspaces WHERE id=$1', [closed.id]))).rows[0].note_id, closed.note_id);
  });

  it('offers the note of a just-attached visit back on load, so a lost acknowledgement is not rewritten', async () => {
    const closed = await attachVisit();
    const offered = await action(actor, 'load', scope());
    assert.equal(offered?.state, 'attached');
    assert.equal(offered?.note_id, closed.note_id);
    // Nothing of the visit's text is returned with it.
    assert.deepEqual(offered?.payload, {});
  });

  it('does not offer a closed visit that was discarded after the attach', async () => {
    await attachVisit();
    const next = await action(actor, 'save', { ...scope(), sessionId: session, expectedVersion: 0, mutationId: randomUUID(), payload: base });
    await action(actor, 'discard', { ...scope(), id: next.id, sessionId: session, expectedVersion: next.version, mutationId: randomUUID() });
    assert.equal(await action(actor, 'load', scope()), null);
  });

  it('prefers an open visit over a closed one', async () => {
    await attachVisit();
    const open = await action(actor, 'save', { ...scope(), sessionId: session, expectedVersion: 0, mutationId: randomUUID(), payload: base });
    assert.equal((await action(actor, 'load', scope()))?.id, open.id);
    await action(actor, 'discard', { ...scope(), id: open.id, sessionId: session, expectedVersion: open.version, mutationId: randomUUID() });
  });

  it('stops offering a walk-in visit after the recovery window, but keeps offering a scheduled visit\'s note', async () => {
    const walkIn = await attachVisit();
    await db.withoutActor(tx => tx.query(`UPDATE public.scribe_workspaces SET updated_at = now() - interval '40 hours' WHERE id=$1`, [walkIn.id]));
    assert.equal(await action(actor, 'load', scope()), null);

    const scheduled = await attachVisit({ appointmentId });
    await db.withoutActor(tx => tx.query(`UPDATE public.scribe_workspaces SET updated_at = now() - interval '400 hours' WHERE id=$1`, [scheduled.id]));
    assert.equal((await action(actor, 'load', scope({ appointmentId })))?.note_id, scheduled.note_id);
  });

  it('claims, in the attach transaction, the recordings whose audio is all in the transcript', async () => {
    const whole = await openRecording(3), partial = await openRecording(5), legacy = await openRecording(2), notIncluded = await openRecording(1), otherChart = await openRecording(1, otherPatient);
    await attachVisit({}, { ...base, includedRecordingIds: [whole, partial, legacy, otherChart],
      // Three of three transcribed; three of five (a later capture was flushed but never transcribed);
      // legacy payloads carry no counts and meant "all of it".
      includedSegments: { [whole]: 3, [partial]: 3 } });
    assert.equal(await recordingStatus(whole), 'claimed');
    assert.equal(await recordingStatus(legacy), 'claimed');
    assert.equal(await recordingStatus(partial), 'recording', 'audio that was never transcribed stays recoverable');
    assert.equal(await recordingStatus(notIncluded), 'recording');
    assert.equal(await recordingStatus(otherChart), 'recording', 'another chart\'s recording is never claimed');
  });

  it('accepts a long visit with the transcript held three times over', async () => {
    const transcript = 'The patient describes a cough. '.repeat(3800);
    assert.ok(transcript.length > 115000 && transcript.length < 200000);
    const payload = { ...base, transcript, turns: [{ speaker: 'other', text: transcript }],
      review: { sourceKey: JSON.stringify([patientId, null, [['t', transcript]]]), checkedNote: 'Plan: review', claims: [], omissions: [], inconclusive: false, marks: [] } };
    const saved = await action(actor, 'save', { ...scope(), sessionId: session, expectedVersion: 0, mutationId: randomUUID(), payload });
    assert.equal(saved.payload.transcript.length, transcript.length);
    await action(actor, 'discard', { ...scope(), id: saved.id, sessionId: session, expectedVersion: saved.version, mutationId: randomUUID() });
  });

  it('says which field was refused, without echoing its contents', async () => {
    const secret = 'PRIVATE-DETAIL';
    await assert.rejects(
      action(actor, 'save', { ...scope(), sessionId: session, expectedVersion: 0, mutationId: randomUUID(), payload: { ...base, turns: [{ speaker: 'patient', text: secret, participant: '   ' }] } }),
      (error: { status: number; message: string }) => error.status === 400 && /turns\.0\.participant/.test(error.message) && !error.message.includes(secret));
  });
});

describe('workspace failures the caller can act on', () => {
  it('maps constraint failures to 4xx with a reason, and leaves unknown ones as unconfirmed', async () => {
    assert.equal(workspaceFailure({ code: '23505' })?.status, 409);
    assert.match(workspaceFailure({ code: '23505' })!.message, /another device/);
    assert.equal(workspaceFailure({ code: '23503' })?.status, 409);
    assert.equal(workspaceFailure({ code: '42501' })?.status, 403);
    assert.equal(workspaceFailure({ code: '23514' })?.status, 400);
    assert.equal(workspaceFailure({ code: '57P01' }), null);
    assert.equal(workspaceFailure(new Error('connection reset')), null);
  });
});

// Both suites share one pool; it is closed once, after the last of them.
after(async () => {
  if (!process.env.DATABASE_ADMIN_URL) return;
  const db = await import('../db.js');
  await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
});
