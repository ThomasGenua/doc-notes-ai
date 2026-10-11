import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { PDFDocument } from 'pdf-lib';

describe('connected workflows on restricted PostgreSQL', { skip: !process.env.DATABASE_URL }, () => {
  let db: typeof import('../../db.js'), intake: typeof import('./intake.js'), results: typeof import('./results.js'), meds: typeof import('./medications.js'), pdf: typeof import('./pdf-service.js'), sources: typeof import('./sources.js');
  let api: Server, storage: Server, base = '', token = '', etag = '"first"';
  const doctor = { userId: randomUUID(), email: `${randomUUID()}@test.local` }, other = { userId: randomUUID(), email: `${randomUUID()}@test.local` }, portal = { userId: randomUUID(), email: `${randomUUID()}@test.local` };
  const patient = randomUUID(), otherPatient = randomUUID(), appointment = randomUUID(), document = randomUUID();
  const report = { id: randomUUID(), patientId: patient, appointmentId: appointment, language: 'fr', answers: { concerns: 'Synthetic concern', timeline: '', medications: 'Drug A 5 mg', allergies: '', changes: '', questions: '' }, confirmed: true };
  const newLab = async () => (await db.withActor(doctor, tx => tx.query<{ id: string }>(`INSERT INTO public.lab_results(physician_id,patient_id,patient_name,test_name,test_date,value)
    VALUES($1,$2,'Synthetic Workflow','Synthetic test',current_date,'5') RETURNING id`, [doctor.userId, patient]))).rows[0]!.id;
  async function startResult() {
    const sourceId = await newLab(); const source = await results.resultAction(doctor, 'source', { patientId: patient, kind: 'lab', sourceId }) as { hash: string };
    const body = { id: randomUUID(), patientId: patient, kind: 'lab', sourceId, sourceHash: source.hash, version: 0, mutationId: randomUUID(), confirmed: true };
    const data = await results.resultAction(doctor, 'start', body) as { item: { id: string; version: number; state: string } };
    return { body, item: data.item };
  }
  before(async () => {
    storage = createServer((_req, res) => { res.writeHead(200, { ETag: etag, 'Content-Length': 100 }); res.end(); });
    await new Promise<void>(resolve => storage.listen(0, '127.0.0.1', resolve));
    process.env.S3_ENDPOINT = `http://127.0.0.1:${(storage.address() as { port: number }).port}`;
    db = await import('../../db.js'); intake = await import('./intake.js'); results = await import('./results.js'); meds = await import('./medications.js'); pdf = await import('./pdf-service.js'); sources = await import('./sources.js');
    await db.withoutActor(async tx => {
      for (const actor of [doctor, other, portal]) await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [actor.userId, actor.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,current_medications) VALUES($1,$2,'Synthetic','Workflow',ARRAY['Drug A 5 mg']),($3,$4,'Other','Workflow',ARRAY[]::text[])", [patient, doctor.userId, otherPatient, other.userId]);
      await tx.query("INSERT INTO public.appointments(id,physician_id,patient_id,patient_name,scheduled_at,duration_minutes,status) VALUES($1,$2,$3,'Synthetic Workflow',now()+interval '3 days',30,'scheduled')", [appointment, doctor.userId, patient]);
      await tx.query('INSERT INTO public.patient_portal_accounts(patient_id,email,is_active) VALUES($1,$2,true)', [patient, portal.email]);
      await tx.query(`INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size)
        VALUES($1,$2,$3,'Synthetic Workflow','synthetic-summary.pdf',$4,'application/pdf',100)`, [document, doctor.userId, patient, `${doctor.userId}/${document}.pdf`]);
    });
    await db.withActor(doctor, async tx => {
      await tx.query("SET LOCAL app.document_text_write='on'");
      await tx.query(`INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at)
        VALUES($1,$2,$3,$4,'"first"','en','approved',$5::jsonb,now())`, [document, doctor.userId, patient, `${doctor.userId}/${document}.pdf`, JSON.stringify([{ page: 1, method: 'embedded', text: 'Stop Drug A 5 mg after review.', reviewedText: 'Stop Drug A 5 mg after review.', included: true, reviewed: true }])]);
    });
    const { buildApp } = await import('../../app.js'), { issueAccessToken } = await import('../../auth/tokens.js');
    token = await issueAccessToken(doctor); api = createServer(buildApp()); await new Promise<void>(resolve => api.listen(0, '127.0.0.1', resolve)); base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });
  after(async () => {
    if (api) await new Promise<void>(resolve => api.close(() => resolve()));
    if (storage) await new Promise<void>(resolve => storage.close(() => resolve()));
    if (!db) return;
    await db.withoutActor(async tx => {
      await tx.query("SET LOCAL app.allow_destructive_purge='on'");
      await tx.query('DELETE FROM public.clinic_pdf_copies WHERE physician_id=$1', [doctor.userId]);
      await tx.query('DELETE FROM public.clinic_pdf_templates WHERE physician_id=$1', [doctor.userId]);
      await tx.query('DELETE FROM public.medication_comparison_reviews WHERE physician_id=$1', [doctor.userId]);
      await tx.query('DELETE FROM public.patients WHERE id=ANY($1::uuid[])', [[patient, otherPatient]]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[doctor.userId, other.userId, portal.userId]]);
    });
    await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  it('uses a non-superuser role that cannot bypass RLS', async () => {
    const row = (await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0]; assert.equal(row.rolsuper, false); assert.equal(row.rolbypassrls, false);
  });
  it('refuses unauthenticated routes and generic workflow-table access', async () => {
    assert.equal((await fetch(`${base}/clinical/connected/results/list`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
    for (const table of ['visit_intakes','clinic_pdf_templates','clinic_pdf_copies','medication_comparison_reviews','result_followthrough','result_followthrough_events']) assert.equal((await fetch(`${base}/data/${table}?select=*`, { headers: { Authorization: `Bearer ${token}` } })).status, 403);
  });
  it('binds patient submissions to their portal account, exact appointment and immutable retry', async () => {
    assert.equal((await intake.intakeAction(portal, 'portal-options', { patientId: patient }) as { items: unknown[] }).items.length, 1);
    await assert.rejects(intake.intakeAction(portal, 'submit', { ...report, patientId: otherPatient }), { status: 404 });
    await assert.rejects(intake.intakeAction(doctor, 'submit', report), { status: 404 });
    await intake.intakeAction(portal, 'submit', report); await intake.intakeAction(portal, 'submit', report);
    assert.equal((await db.withActor(doctor, tx => tx.query('SELECT id FROM public.visit_intakes WHERE patient_id=$1', [patient]))).rowCount, 1);
    await assert.rejects(intake.intakeAction(portal, 'submit', { ...report, answers: { ...report.answers, concerns: 'Changed' } }), { status: 409 });
    const listed = await intake.intakeAction(doctor, 'list', { patientId: patient, appointmentId: appointment }) as { items: Array<{ hash: string }> };
    const selected = { id: report.id, appointmentId: appointment, hash: listed.items[0]!.hash, fields: ['concerns'] };
    const context = await intake.intakeAction(doctor, 'select', { patientId: patient, selection: selected }) as { context: { answers: unknown } };
    assert.deepEqual(context.context.answers, { concerns: 'Synthetic concern' });
    await assert.rejects(intake.intakeAction(doctor, 'select', { patientId: patient, selection: { ...selected, appointmentId: randomUUID() } }), { status: 409 });
    await assert.rejects(intake.intakeAction(other, 'list', { patientId: patient }), { status: 404 });
  });
  it('separates source opening from review and refuses skipped, stale and duplicate transitions', async () => {
    const { body, item } = await startResult();
    const next = { patientId: patient, id: item.id, version: 1, sourceHash: body.sourceHash, mutationId: randomUUID(), state: 'completed', plan: 'No further action', communication: 'Discussed today', confirmed: true };
    await assert.rejects(results.resultAction(doctor, 'advance', next), { status: 409 });
    const review = { ...next, state: 'reviewed' }; const first = await results.resultAction(doctor, 'advance', review) as { item: { version: number } };
    const replay = await results.resultAction(doctor, 'advance', review) as { item: { version: number } }; assert.equal(first.item.version, replay.item.version);
    await assert.rejects(results.resultAction(doctor, 'advance', { ...review, mutationId: randomUUID() }), { status: 409 });
    const data = await results.resultAction(doctor, 'read', { patientId: patient, id: item.id }) as unknown as { item: { state: string }; events: unknown[] }; assert.equal(data.item.state, 'reviewed'); assert.equal(data.events.length, 2);
    await assert.rejects(results.resultAction(other, 'read', { patientId: patient, id: item.id }), { status: 404 });
    await assert.rejects(results.resultAction(doctor, 'start', { ...body, id: randomUUID(), mutationId: randomUUID() }), { status: 409 });
  });
  it('requires restarting review after a lab result changes', async () => {
    const { body, item } = await startResult(); await db.withActor(doctor, tx => tx.query("UPDATE public.lab_results SET value='6' WHERE id=$1", [body.sourceId]));
    await assert.rejects(results.resultAction(doctor, 'advance', { patientId: patient, id: item.id, version: 1, sourceHash: body.sourceHash, state: 'reviewed', mutationId: randomUUID(), confirmed: true }), { status: 409 });
    const current = await results.resultAction(doctor, 'read', { patientId: patient, id: item.id }) as unknown as { source: { hash: string }; sourceCurrent: boolean }; assert.equal(current.sourceCurrent, false);
    const restarted = await results.resultAction(doctor, 'reopen', { patientId: patient, id: item.id, version: 1, sourceHash: current.source.hash, mutationId: randomUUID(), confirmed: true }) as { item: { state: string; version: number } }; assert.equal(restarted.item.state, 'received'); assert.equal(restarted.item.version, 2);
  });
  it('rechecks document originals and chart-summary identity before applying selected changes', async () => {
    const prepared = await meds.medicationAction(doctor, 'prepare', { patientId: patient, documentId: document }) as { sourceHash: string; chartHash: string };
    const body = { id: randomUUID(), patientId: patient, documentId: document, ...prepared, changes: [{ action: 'stop', before: 'Drug A 5 mg', after: null, quote: 'Stop Drug A 5 mg after review.' }], confirmed: true };
    const request = { id: body.id, patientId: patient, documentId: document, sourceHash: body.sourceHash, chartHash: body.chartHash, changes: body.changes, confirmed: true };
    etag = '"changed"'; await assert.rejects(meds.medicationAction(doctor, 'apply', request), { status: 409 }); etag = '"first"';
    await assert.rejects(meds.medicationAction(doctor, 'apply', { ...request, chartHash: '0'.repeat(64) }), { status: 409 });
    await meds.medicationAction(doctor, 'apply', request); const replay = await meds.medicationAction(doctor, 'apply', request) as { replayed: boolean }; assert.equal(replay.replayed, true);
    assert.deepEqual((await db.withActor(doctor, tx => tx.query('SELECT current_medications FROM public.patients WHERE id=$1', [patient]))).rows[0].current_medications, []);
  });
  it('requires all PDF fields reviewed, preserves export retry identity and refuses other clinicians', async () => {
    const doc = await PDFDocument.create(); doc.addPage([612, 792]); const original = Buffer.from(await doc.save()).toString('base64');
    const templateId = randomUUID(), copyId = randomUUID();
    const fields = [{ name: 'entry', label: 'Entry', answerKind: 'judgment', required: true, placement: { page: 1, x: 50, y: 600, width: 300, height: 35, multiline: false } }];
    const input = { id: templateId, name: 'Synthetic blank', original, fields, blankConfirmed: true };
    await pdf.pdfAction(doctor, 'save', input); await pdf.pdfAction(doctor, 'save', input);
    await assert.rejects(pdf.pdfAction(other, 'preview', { patientId: patient, templateId }), { status: 404 });
    const copy = { id: copyId, patientId: patient, templateId, answers: { entry: 'Clinician-entered synthetic answer' }, reviewed: ['entry'], approved: true };
    await assert.rejects(pdf.pdfAction(doctor, 'export', { ...copy, reviewed: [] }), { status: 409 });
    await pdf.pdfAction(doctor, 'export', copy); await pdf.pdfAction(doctor, 'export', copy);
    assert.equal((await db.withActor(doctor, tx => tx.query('SELECT id FROM public.clinic_pdf_copies WHERE id=$1', [copyId]))).rowCount, 1);
    await assert.rejects(pdf.pdfAction(doctor, 'export', { ...copy, answers: { entry: 'Different' } }), { status: 409 });
  });
  it('does not disclose saved intake context across clinicians or patients', async () => {
    const noteId = randomUUID();
    await db.withActor(doctor, tx => tx.query(`INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes)
      VALUES($1,$2,$3,'Synthetic Workflow','Synthetic note')`, [noteId, doctor.userId, patient]));
    assert.equal(await intake.savedIntakePrompt(doctor, patient, noteId), '');
    await assert.rejects(intake.savedIntakePrompt(other, otherPatient, noteId), { status: 404 });
    await assert.rejects(intake.savedIntakePrompt(doctor, otherPatient, noteId), { status: 404 });
    await assert.rejects(intake.savedIntakePrompt(doctor, patient, 'invalid'), { status: 400 });
  });
  it('refuses archived charts, cross-chart sources and direct history rewrites', async () => {
    await assert.rejects(db.withActor(other, tx => sources.readSources(tx, other, otherPatient, [{ id: document, kind: 'document' }])), { status: 404 });
    const { item } = await startResult();
    await assert.rejects(db.withActor(doctor, tx => tx.query("UPDATE public.result_followthrough SET state='completed' WHERE id=$1", [item.id])), { code: '42501' });
    await assert.rejects(db.withActor(doctor, tx => tx.query("UPDATE public.result_followthrough_events SET state='completed' WHERE followthrough_id=$1", [item.id])), { code: '42501' });
    await db.withActor(doctor, tx => tx.query('UPDATE public.patients SET archived_at=now() WHERE id=$1', [patient]));
    try { await assert.rejects(results.resultAction(doctor, 'read', { patientId: patient, id: item.id }), { status: 404 }); }
    finally { await db.withActor(doctor, tx => tx.query('UPDATE public.patients SET archived_at=NULL WHERE id=$1', [patient])); }
  });
});
