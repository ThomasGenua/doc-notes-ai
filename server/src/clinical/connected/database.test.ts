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
  const practice=randomUUID();
  const resultStamp=async(resultId:string)=>(await db.withActor(doctor,tx=>tx.query('SELECT public.clinic_result_source_stamp($1) AS stamp',[resultId]))).rows[0].stamp as string;
  async function blankTemplate() {
    const doc=await PDFDocument.create();doc.addPage([612,792]);
    const templateId=randomUUID();
    await pdf.pdfAction(doctor,'save',{id:templateId,name:'Synthetic clinic form',original:Buffer.from(await doc.save()).toString('base64'),fields:[{name:'answer',label:'Answer',answerKind:'judgment',required:false,placement:{page:1,x:30,y:600,width:300,height:50,multiline:true}}],blankConfirmed:true});
    return templateId;
  }
  const report = { id: randomUUID(), patientId: patient, appointmentId: appointment, language: 'fr', answers: { concerns: 'Synthetic concern', timeline: '', medications: 'Drug A 5 mg', allergies: '', changes: '', questions: '' }, confirmed: true };
  const newLab = async () => (await db.withActor(doctor, tx => tx.query<{ id: string }>(`INSERT INTO public.lab_results(physician_id,patient_id,patient_name,test_name,test_date,value)
    VALUES($1,$2,'Synthetic Workflow','Synthetic test',current_date,'5') RETURNING id`, [doctor.userId, patient]))).rows[0]!.id;
  async function startResult() {
    const sourceId = await newLab(); const source = await results.resultAction(doctor, 'source', { patientId: patient, kind: 'lab', sourceId }) as { hash: string; existingId: string | null };
    assert.equal(source.existingId, null);
    const body = { id: randomUUID(), patientId: patient, kind: 'lab', sourceId, sourceHash: source.hash, version: 0, mutationId: randomUUID(), confirmed: true };
    const data = await results.resultAction(doctor, 'start', body) as { item: { id: string; version: number; state: string } };
    const currentSource = await results.resultAction(doctor, 'source', { patientId: patient, kind: 'lab', sourceId }) as { existingId: string | null };
    assert.equal(currentSource.existingId, data.item.id);
    return { body, item: data.item };
  }
  before(async () => {
    storage = createServer((_req, res) => { res.writeHead(200, { ETag: etag, 'Content-Length': 100 }); res.end(); });
    await new Promise<void>(resolve => storage.listen(0, '127.0.0.1', resolve));
    process.env.S3_ENDPOINT = `http://127.0.0.1:${(storage.address() as { port: number }).port}`;
    process.env.AWS_ACCESS_KEY_ID ??= 'test-access-key'; process.env.AWS_SECRET_ACCESS_KEY ??= 'test-secret-key';
    db = await import('../../db.js'); intake = await import('./intake.js'); results = await import('./results.js'); meds = await import('./medications.js'); pdf = await import('./pdf-service.js'); sources = await import('./sources.js');
    await db.withoutActor(async tx => {
      for (const actor of [doctor, other, portal]) await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [actor.userId, actor.email]);
      // Clinical routes require an active subscription (#252); the portal account is a patient's.
      for (const actor of [doctor, other]) await tx.query("INSERT INTO public.gptdoc_subscriptions(user_id,plan_key,status) VALUES($1,'pro_monthly','active')", [actor.userId]);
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
      await tx.query('DELETE FROM public.clinic_pdf_drafts WHERE physician_id=$1',[doctor.userId]);
      await tx.query('DELETE FROM public.clinic_pdf_templates WHERE physician_id=$1',[other.userId]);
      await tx.query('DELETE FROM public.clinic_pdf_templates WHERE physician_id=$1', [doctor.userId]);
      await tx.query('DELETE FROM public.medication_comparison_reviews WHERE physician_id=$1', [doctor.userId]);
      await tx.query('DELETE FROM public.tasks WHERE physician_id=$1',[doctor.userId]);
      await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1',[doctor.userId]);
      await tx.query('DELETE FROM public.patients WHERE id=ANY($1::uuid[])', [[patient, otherPatient]]);
      await tx.query('DELETE FROM public.practices WHERE id=$1',[practice]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[doctor.userId, other.userId, portal.userId]]);
    });
    await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  it('uses a non-superuser role that cannot bypass RLS', async () => {
    const row = (await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0]; assert.equal(row.rolsuper, false); assert.equal(row.rolbypassrls, false);
  });
  it('round-trips exact template versions over HTTP and refuses stale editor writes',async()=>{
    const templateId=randomUUID(),headers={Authorization:`Bearer ${token}`,'Content-Type':'application/json',Prefer:'return=representation'};
    await db.withActor(doctor,tx=>tx.query("INSERT INTO public.note_templates(id,physician_id,name,updated_at) VALUES($1,$2,'Synthetic exact-version template','2026-10-01T10:00:00.123456Z')",[templateId,doctor.userId]));
    try {
      const read=await fetch(`${base}/data/note_templates?id=eq.${templateId}&select=id,name,updated_at`,{headers});assert.equal(read.status,200);
      const rows=await read.json() as Array<{updated_at:string}>;assert.equal(rows.length,1);assert.match(rows[0]!.updated_at,/\.123456/);
      const url=`${base}/data/note_templates?id=eq.${templateId}&updated_at=eq.${encodeURIComponent(rows[0]!.updated_at)}`;
      const saved=await fetch(url,{method:'PATCH',headers,body:JSON.stringify({name:'First confirmed edit'})});assert.equal(saved.status,200);assert.equal((await saved.json() as unknown[]).length,1);
      const stale=await fetch(url,{method:'PATCH',headers,body:JSON.stringify({name:'Stale edit must not win'})});assert.equal(stale.status,200);assert.deepEqual(await stale.json(),[]);
      assert.equal((await db.withActor(doctor,tx=>tx.query('SELECT name FROM public.note_templates WHERE id=$1',[templateId]))).rows[0].name,'First confirmed edit');
    } finally {await db.withActor(doctor,tx=>tx.query('DELETE FROM public.note_templates WHERE id=$1',[templateId]));}
  });
  it('refuses unauthenticated routes and generic workflow-table access', async () => {
    assert.equal((await fetch(`${base}/clinical/connected/results/list`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
    for (const table of ['filing_resolution_work','result_response_drafts','visit_intakes','clinic_pdf_templates','clinic_pdf_copies','clinic_pdf_drafts','clinic_pdf_draft_versions','clinic_pdf_publications','visit_intake_amendments','visit_intake_reviews','clinic_action_links','clinic_work_coverage','medication_comparison_reviews','result_followthrough','result_followthrough_events']) assert.equal((await fetch(`${base}/data/${table}?select=*`, { headers: { Authorization: `Bearer ${token}` } })).status, 403);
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
  it('pre-charts an upcoming visit once, as an unsigned labelled draft with blanks, and lists it', async () => {
    type Queue = { items: Array<{ appointmentId: string; hash: string; noteId: string | null; noteHash: string | null }> };
    const queued = (await intake.intakeAction(doctor, 'prechart-queue', {}) as Queue).items.find(i => i.appointmentId === appointment)!;
    assert.equal(queued.noteId, null);
    assert.equal((await intake.intakeAction(other, 'prechart-queue', {}) as Queue).items.some(i => i.appointmentId === appointment), false);
    const heading = 'Patient-reported before the visit (pre-visit intake, not confirmed by the clinician)';
    const notes = `SUBJECTIVE:\n${heading}, submitted 2026-11-15, written in French:\n- Main concerns: Synthetic concern\nFollow-up of ***.\n\nOBJECTIVE:\nPertinent findings: ***`;
    const body = { id: randomUUID(), patientId: patient, templateName: 'Follow-up visit', notes, selection: { id: report.id, appointmentId: appointment, hash: queued.hash, fields: ['concerns'] } };
    await assert.rejects(intake.intakeAction(doctor, 'prechart', { ...body, notes: notes.replaceAll('***', 'normal') }), { status: 400 });
    await assert.rejects(intake.intakeAction(doctor, 'prechart', { ...body, notes: notes.replace(heading, 'History') }), { status: 400 });
    await assert.rejects(intake.intakeAction(other, 'prechart', body), { status: 404 });
    assert.deepEqual(await intake.intakeAction(doctor, 'prechart', body), { noteId: body.id, created: true });
    assert.deepEqual(await intake.intakeAction(doctor, 'prechart', body), { noteId: body.id, created: false });
    assert.deepEqual(await intake.intakeAction(doctor, 'prechart', { ...body, id: randomUUID() }), { noteId: body.id, created: false });
    const note = (await db.withActor(doctor, tx => tx.query('SELECT status,signed_at,template_name,intake_context FROM public.patient_notes WHERE id=$1', [body.id]))).rows[0];
    assert.equal(note.status, 'draft'); assert.equal(note.signed_at, null); assert.equal(note.template_name, 'Pre-chart: Follow-up visit');
    assert.deepEqual(note.intake_context.answers, { concerns: 'Synthetic concern' });
    const listed = (await intake.intakeAction(doctor, 'prechart-queue', {}) as Queue).items.find(i => i.appointmentId === appointment)!;
    assert.equal(listed.noteId, body.id); assert.equal(listed.noteHash, queued.hash);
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
  it('persists form drafts, rejects stale writers and retains immutable versions',async()=>{
    const templateId=await blankTemplate(),draftId=randomUUID();
    const body={id:draftId,patientId:patient,templateId,version:0,mutationId:randomUUID(),answers:{answer:'First answer'},reviewed:[]};
    const first=await pdf.pdfAction(doctor,'save-draft',body) as {item:{version:number}};assert.equal(first.item.version,1);
    assert.equal((await pdf.pdfAction(doctor,'save-draft',body) as {item:{version:number}}).item.version,1);
    await assert.rejects(pdf.pdfAction(other,'open-draft',{id:draftId,patientId:patient}),{status:404});
    await assert.rejects(pdf.pdfAction(doctor,'save-draft',{...body,mutationId:randomUUID(),answers:{answer:'Stale'}}),{status:409});
    const next={...body,version:1,mutationId:randomUUID(),answers:{answer:'Second answer'},reviewed:['answer']};
    await pdf.pdfAction(doctor,'save-draft',next);
    const loaded=await pdf.pdfAction(doctor,'open-draft',{id:draftId,patientId:patient}) as unknown as {item:{answers:unknown;version:number};versions:unknown[]};
    assert.equal(loaded.item.version,2);assert.deepEqual(loaded.item.answers,{answer:'Second answer'});assert.equal(loaded.versions.length,2);
    await assert.rejects(db.withActor(doctor,tx=>tx.query("UPDATE public.clinic_pdf_draft_versions SET answers='{}' WHERE draft_id=$1",[draftId])),{code:'42501'});
    await pdf.pdfAction(doctor,'save-draft',{...next,version:2,mutationId:randomUUID(),discard:true});
    await assert.rejects(pdf.pdfAction(doctor,'save-draft',{...next,version:3,mutationId:randomUUID()}),{status:409});
    const listed=await pdf.pdfAction(doctor,'drafts',{patientId:patient}) as {items:Array<{id:string}>};assert.ok(!listed.items.some(row=>row.id===draftId));
  });
  it('retains the original intake, detects corrections and binds review to the corrected hash',async()=>{
    const list=await intake.intakeAction(doctor,'list',{patientId:patient}) as {items:Array<{hash:string}>};const hash=list.items[0]!.hash;
    const amendment={id:randomUUID(),patientId:patient,intakeId:report.id,expectedHash:hash,language:'fr',answers:{...report.answers,concerns:'Corrected synthetic concern'},confirmed:true};
    await intake.intakeAction(portal,'amend',amendment);await intake.intakeAction(portal,'amend',amendment);
    const chosen={id:report.id,appointmentId:appointment,hash,fields:['concerns']};
    await assert.rejects(intake.intakeAction(doctor,'select',{patientId:patient,selection:chosen}),{status:409});
    await assert.rejects(intake.intakeAction(other,'amend',amendment),{status:404});
    const current=await intake.intakeAction(doctor,'list',{patientId:patient}) as {items:Array<{hash:string;answers:typeof report.answers;original_answers:typeof report.answers;reviewed_at:unknown}>};
    assert.equal(current.items[0]!.original_answers.concerns,report.answers.concerns);assert.equal(current.items[0]!.answers.concerns,amendment.answers.concerns);assert.equal(current.items[0]!.reviewed_at,null);
    await intake.intakeAction(doctor,'review',{id:randomUUID(),patientId:patient,selection:{...chosen,hash:current.items[0]!.hash},confirmed:true});
    assert.ok((await intake.intakeAction(doctor,'list',{patientId:patient}) as typeof current).items[0]!.reviewed_at);
    await assert.rejects(db.withActor(portal,tx=>tx.query("UPDATE public.visit_intake_amendments SET answers='{}' WHERE id=$1",[amendment.id])),{code:'42501'});
    const second={...amendment,id:randomUUID(),expectedHash:current.items[0]!.hash,answers:report.answers};await intake.intakeAction(portal,'amend',second);
    assert.equal((await intake.intakeAction(doctor,'list',{patientId:patient}) as typeof current).items[0]!.reviewed_at,null);
  });
  it('shares only blank template versions with active practice members',async()=>{
    const library=await import('./pdf-library.js');
    await db.withoutActor(async tx=>{await tx.query("INSERT INTO public.practices(id,name) VALUES($1,'Synthetic forms practice')",[practice]);for(const actor of [doctor,other])await tx.query('INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,$3,true)',[practice,actor.userId,actor===doctor?'provider':'staff']);});
    const templateId=await blankTemplate(),publicationId=randomUUID();
    const publish={id:publicationId,templateId,practiceId:practice,blankConfirmed:true};await library.pdfLibraryAction(doctor,'publish',publish);await library.pdfLibraryAction(doctor,'publish',publish);
    const list=await library.pdfLibraryAction(other,'list',{}) as {items:Array<{id:string}>};assert.ok(list.items.some(row=>row.id===publicationId));
    assert.equal((await library.pdfLibraryAction(portal,'list',{}) as typeof list).items.length,0);
    const importedId=randomUUID();await library.pdfLibraryAction(other,'import',{id:importedId,publicationId,confirmed:true});
    await assert.rejects(library.pdfLibraryAction(other,'publish',{...publish,id:randomUUID(),templateId:importedId}),{status:403});
    const nextId=randomUUID();await library.pdfLibraryAction(doctor,'publish',{...publish,id:nextId,previousId:publicationId});
    const latest=await library.pdfLibraryAction(other,'list',{}) as typeof list;assert.ok(latest.items.some(row=>row.id===nextId));assert.ok(!latest.items.some(row=>row.id===publicationId));
    await assert.rejects(library.pdfLibraryAction(doctor,'publish',{...publish,id:randomUUID(),previousId:publicationId}),{code:'23505'});
    await db.withoutActor(tx=>tx.query('UPDATE public.practice_members SET is_active=false WHERE practice_id=$1 AND user_id=$2',[practice,other.userId]));
    assert.equal((await library.pdfLibraryAction(other,'list',{}) as typeof list).items.length,0);
    await assert.rejects(library.pdfLibraryAction(other,'import',{id:randomUUID(),publicationId,confirmed:true}),{status:404});
    await db.withoutActor(tx=>tx.query('UPDATE public.practice_members SET is_active=true WHERE practice_id=$1 AND user_id=$2',[practice,other.userId]));
    await library.pdfLibraryAction(doctor,'withdraw',{id:publicationId,confirmed:true});
    await assert.rejects(library.pdfLibraryAction(other,'import',{id:randomUUID(),publicationId,confirmed:true}),{status:404});
    await assert.rejects(library.pdfLibraryAction(other,'import',{id:randomUUID(),publicationId:nextId,confirmed:true}),{status:404});
    assert.ok((await pdf.pdfAction(other,'list',{}) as {items:Array<{id:string}>}).items.some(row=>row.id===importedId));
  });
  it('unifies work without granting staff chart access and pauses handoffs when a linked source changes',async()=>{
    const inbox=await import('./inbox.js'),handoffs=await import('../task-handoffs.js');
    const started=await startResult();const link={id:randomUUID(),patientId:patient,kind:'result',sourceId:started.item.id,sourceStamp:await resultStamp(started.item.id),title:'Follow up synthetic result',instructions:'Private task instructions',dueDate:null,confirmed:true};
    const linked=await inbox.inboxAction(doctor,'link-task',link) as {taskId:string};assert.equal((await inbox.inboxAction(doctor,'link-task',link) as typeof linked).taskId,linked.taskId);
    await assert.rejects(inbox.inboxAction(other,'link-task',link),{status:404});
    const assigned=await handoffs.taskHandoffAction(doctor,'assign',{taskId:linked.taskId,practiceId:practice,assigneeId:other.userId,title:'Shared action',instructions:'Only this shared text',dueDate:null,version:0,mutationId:randomUUID()}) as {item:{id:string;version:number}};
    const staffPage=await inbox.inboxAction(other,'list',{}) as {items:Array<{kind:string;patient_id:string|null;title:string}>};
    const visible=staffPage.items.find(row=>row.kind==='handoff');assert.ok(visible);assert.equal(visible.patient_id,null);assert.equal(visible.title,'Shared action');assert.ok(!JSON.stringify(staffPage).includes('Private task instructions'));
    await results.resultAction(doctor,'advance',{patientId:patient,id:started.item.id,version:1,sourceHash:started.body.sourceHash,state:'reviewed',mutationId:randomUUID(),confirmed:true});
    assert.ok(!(await inbox.inboxAction(other,'list',{}) as typeof staffPage).items.some(row=>row.kind==='handoff'));
    await assert.rejects(handoffs.taskHandoffAction(other,'acknowledge',{id:assigned.item.id,version:assigned.item.version,mutationId:randomUUID()}),{status:404});
    await assert.rejects(db.withActor(doctor,tx=>tx.query("UPDATE public.tasks SET status='completed' WHERE id=$1",[linked.taskId])),{code:'42501'});
    await inbox.inboxAction(doctor,'refresh-link',{...link,sourceStamp:await resultStamp(started.item.id),instructions:'Reviewed updated source'});
    assert.ok(!(await inbox.inboxAction(other,'list',{}) as typeof staffPage).items.some(row=>row.kind==='handoff'));
    const page=await inbox.inboxAction(doctor,'list',{}) as {items:Array<{kind:string;source_changed:boolean}>};assert.ok(page.items.some(row=>row.kind==='result'&&!row.source_changed));
    await db.withActor(doctor,tx=>tx.query("UPDATE public.lab_results SET value='7' WHERE id=$1",[started.body.sourceId]));
    assert.equal((await inbox.inboxAction(doctor,'read-task',{id:linked.taskId}) as {task:{source_current:boolean}}).task.source_current,false);
    await assert.rejects(db.withActor(doctor,tx=>tx.query("UPDATE public.tasks SET status='completed' WHERE id=$1",[linked.taskId])),{code:'42501'});
    assert.equal((await db.withActor(other,tx=>tx.query('SELECT public.clinic_result_source_stamp($1) AS stamp',[started.item.id]))).rows[0].stamp,null);
  });
  it('pauses a document-linked task when its approved source review is withdrawn',async()=>{
    const inbox=await import('./inbox.js');
    const source=await results.resultAction(doctor,'source',{patientId:patient,kind:'document',sourceId:document}) as {hash:string};
    const started=await results.resultAction(doctor,'start',{id:randomUUID(),patientId:patient,kind:'document',sourceId:document,sourceHash:source.hash,version:0,mutationId:randomUUID(),confirmed:true}) as {item:{id:string}};
    const linked=await inbox.inboxAction(doctor,'link-task',{id:randomUUID(),patientId:patient,kind:'result',sourceId:started.item.id,sourceStamp:await resultStamp(started.item.id),title:'Reviewed document task',instructions:'Synthetic instructions',dueDate:null,confirmed:true}) as {taskId:string};
    assert.equal((await inbox.inboxAction(doctor,'read-task',{id:linked.taskId}) as {task:{source_current:boolean}}).task.source_current,true);
    await db.withActor(doctor,async tx=>{await tx.query("SET LOCAL app.document_text_write='on'");await tx.query("UPDATE public.document_text_reviews SET state='draft',reviewed_at=NULL,version=version+1 WHERE document_id=$1",[document]);});
    assert.equal(await resultStamp(started.item.id),null);
    assert.equal((await inbox.inboxAction(doctor,'read-task',{id:linked.taskId}) as {task:{source_current:boolean}}).task.source_current,false);
    await assert.rejects(db.withActor(doctor,tx=>tx.query("UPDATE public.tasks SET status='completed' WHERE id=$1",[linked.taskId])),{code:'42501'});
    const stale=await inbox.inboxAction(doctor,'read-task',{id:linked.taskId}) as {task:{updated_at:string}};
    const withdraw=(reason:string|null)=>db.withActor(doctor,tx=>tx.query("SELECT public.act_on_follow_up_task($1,'cancel',$2,$3,NULL,'Source approval withdrawn',$4)",[linked.taskId,stale.task.updated_at,reason,randomUUID()]));
    await assert.rejects(withdraw(null),{code:'22023'});await withdraw('no-longer-indicated');
    const withdrawn=(await db.withActor(doctor,tx=>tx.query('SELECT status,closure_outcome FROM public.tasks WHERE id=$1',[linked.taskId]))).rows[0];
    assert.equal(withdrawn.status,'cancelled');assert.equal(withdrawn.closure_outcome,'no-longer-indicated');
  });
  it('keeps completed sources visible while a linked task still needs reconciliation',async()=>{
    const inbox=await import('./inbox.js'),started=await startResult();
    const link={id:randomUUID(),patientId:patient,kind:'result',sourceId:started.item.id,sourceStamp:await resultStamp(started.item.id),title:'Outstanding task',instructions:'Explicit private instructions',dueDate:null,confirmed:true};
    const linked=await inbox.inboxAction(doctor,'link-task',link) as {taskId:string};
    let version=1;
    for(const state of ['reviewed','communicated','completed']){
      await results.resultAction(doctor,'advance',{patientId:patient,id:started.item.id,sourceHash:started.body.sourceHash,version:version++,state,communication:'Synthetic communication recorded',plan:'Synthetic result follow-up concluded',mutationId:randomUUID(),confirmed:true});
    }
    const page=await inbox.inboxAction(doctor,'list',{kind:'result',attentionOnly:true}) as {items:Array<{id:string;state:string;source_changed:boolean}>};
    const row=page.items.find(item=>item.id===started.item.id);assert.ok(row);assert.equal(row.state,'completed');assert.equal(row.source_changed,true);
    await assert.rejects(inbox.inboxAction(doctor,'link-task',{...link,id:randomUUID(),sourceStamp:await resultStamp(started.item.id)}),{status:409});
    await inbox.inboxAction(doctor,'refresh-link',{...link,sourceStamp:await resultStamp(started.item.id),instructions:'Reviewed the completed source; reconcile this separate task'});
    const task=(await inbox.inboxAction(doctor,'read-task',{id:linked.taskId}) as {task:{status:string;source_current:boolean}}).task;
    assert.equal(task.source_current,true);assert.equal(task.status,'pending');
  });
  it('versions coverage changes, clears without deleting identity, and never grants portal access',async()=>{
    const inbox=await import('./inbox.js');
    const body={practiceId:practice,backupId:other.userId,startsOn:'2026-01-01',endsOn:'2099-01-01',version:0,mutationId:randomUUID(),confirmed:true};
    await inbox.inboxAction(doctor,'save-coverage',body);await inbox.inboxAction(doctor,'save-coverage',body);
    await assert.rejects(inbox.inboxAction(doctor,'save-coverage',{...body,mutationId:randomUUID()}),{status:409});
    assert.equal((await db.withActor(portal,tx=>tx.query('SELECT physician_id FROM public.clinic_work_coverage WHERE physician_id=$1',[doctor.userId]))).rowCount,0);
    const clear={version:1,mutationId:randomUUID(),confirmed:true};await inbox.inboxAction(doctor,'clear-coverage',clear);await inbox.inboxAction(doctor,'clear-coverage',clear);
    const options=await inbox.inboxAction(doctor,'options',{}) as {coverage:{enabled:boolean;version:number}};assert.equal(options.coverage.enabled,false);assert.equal(options.coverage.version,2);
    await inbox.inboxAction(doctor,'save-coverage',{...body,version:2,mutationId:randomUUID()});
    await assert.rejects(inbox.inboxAction(doctor,'clear-coverage',clear),{status:409});
  });
  it('paginates same-date tasks exactly once and excludes tasks due today from overdue work',async()=>{
    const inbox=await import('./inbox.js'),ids:string[]=Array.from({length:25},()=>randomUUID());
    await db.withActor(doctor,async tx=>{for(const taskId of ids)await tx.query("INSERT INTO public.tasks(id,physician_id,patient_id,title,due_date) VALUES($1,$2,$3,'Synthetic pagination',public.clinic_today())",[taskId,doctor.userId,patient]);});
    type Page={items:Array<{id:string;kind:string;overdue:boolean}>;nextCursor:{due:string;kind:'task';id:string}|null};
    const first=await inbox.inboxAction(doctor,'list',{kind:'task'}) as Page;assert.equal(first.items.length,20);assert.ok(first.nextCursor);
    const second=await inbox.inboxAction(doctor,'list',{kind:'task',cursor:first.nextCursor}) as Page;
    const found=[...first.items,...second.items];assert.equal(new Set(found.map(row=>row.id)).size,found.length);assert.equal(found.filter(row=>ids.includes(row.id)).length,25);
    const overdue=await inbox.inboxAction(doctor,'list',{kind:'task',overdueOnly:true}) as Page;assert.ok(overdue.items.every(row=>!ids.includes(row.id)));
  });
  it('includes unlinked sources, deduplicates linked tasks, and paginates all coverage work without disclosure',async()=>{
    const {coverageAction}=await import('./coverage.js'),{inboxAction}=await import('./inbox.js');
    type Row={id:string;kind:'result'|'referral'|'task';task_id:string|null;linked_task_id:string|null;source_changed:boolean;assigned_to_backup:boolean;overdue:boolean};
    type Page={items:Row[];nextCursor:{kind:Row['kind'];id:string}|null};
    const all=async(actor=doctor,overdueOnly=false)=>{
      const rows:Row[]=[];let cursor:Page['nextCursor']=null;
      do {const page=await coverageAction(actor,'checklist',{overdueOnly,...(cursor?{cursor}:{})}) as Page;rows.push(...page.items);cursor=page.nextCursor;} while(cursor);
      return rows;
    };
    const started=await startResult(),referral=randomUUID();
    await db.withActor(doctor,tx=>tx.query("INSERT INTO public.referrals(id,physician_id,patient_id,patient_name,specialist_name,specialty,reason) VALUES($1,$2,$3,'Synthetic Workflow','Unlinked synthetic referral','Other','Synthetic reason')",[referral,doctor.userId,patient]));
    let rows=await all();assert.ok(rows.some(r=>r.id===referral&&r.kind==='referral'&&!r.task_id));
    const detail=await inboxAction(doctor,'read-referral',{id:referral,patientId:patient}) as {referral:{reason:string;source_stamp:string}};
    assert.equal(detail.referral.reason,'Synthetic reason');assert.ok(detail.referral.source_stamp);
    await assert.rejects(inboxAction(other,'read-referral',{id:referral,patientId:patient}),{status:404});
    await assert.rejects(inboxAction(portal,'read-referral',{id:referral,patientId:patient}),{status:404});
    assert.ok(rows.some(r=>r.id===started.item.id&&r.kind==='result'&&!r.task_id));
    const link={id:randomUUID(),patientId:patient,kind:'result',sourceId:started.item.id,sourceStamp:await resultStamp(started.item.id),title:'Coverage-linked synthetic task',instructions:'Reviewed by owner only',dueDate:null,confirmed:true};
    await inboxAction(doctor,'link-task',link);
    // Operator-only fixture simulates time passing; the UI may not create a past-due task.
    // The admin role owns the table but is not a superuser, so it holds off the lifecycle
    // guards for this one statement instead of setting session_replication_role.
    await db.withoutActor(async tx=>{for(const t of ['tasks_guard_lifecycle','tasks_audit_lifecycle'])await tx.query(`ALTER TABLE public.tasks DISABLE TRIGGER ${t}`);await tx.query("UPDATE public.tasks SET due_date='2000-01-01' WHERE id=$1",[link.id]);for(const t of ['tasks_guard_lifecycle','tasks_audit_lifecycle'])await tx.query(`ALTER TABLE public.tasks ENABLE TRIGGER ${t}`);});
    rows=await all();
    assert.equal(rows.filter(r=>r.id===link.id||r.task_id===link.id).length,1);
    assert.ok(rows.some(r=>r.id===started.item.id&&r.task_id===link.id&&!r.assigned_to_backup&&r.overdue));
    assert.equal(new Set(rows.map(r=>`${r.kind}:${r.id}`)).size,rows.length);assert.ok(rows.length>20);
    assert.ok((await all(doctor,true)).some(r=>r.id===started.item.id));
    assert.ok(!(await all(doctor,true)).some(r=>r.id===referral));
    assert.deepEqual(await all(other),[]);assert.deepEqual(await all(portal),[]);
    await results.resultAction(doctor,'advance',{patientId:patient,id:started.item.id,sourceHash:started.body.sourceHash,version:1,state:'reviewed',mutationId:randomUUID(),confirmed:true});
    assert.equal((await all()).find(r=>r.id===started.item.id)?.source_changed,true);
    await db.withoutActor(tx=>tx.query('DELETE FROM public.referrals WHERE id=$1',[referral]));
    await assert.rejects(coverageAction(doctor,'checklist',{cursor:{kind:'other',id:randomUUID()}}),{status:400});
  });
});
