import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';

// The fields these tests read from workflow replies. Each action returns its
// own part; the services type their replies as unknown on purpose.
interface CasePayload { sources: Array<{ id: string; kind: string; hash: string }>; notes: string; details: Record<string, unknown>; items: Array<Record<string, unknown>> }
interface CaseBody { id: string; patientId: string; kind: string; title: string; state: string; dueOn: string; payload: CasePayload; version: number; patientIdentityHash: string; confirmed: boolean; mutationId: string }
interface CaseReply {
  patientIdentityHash: string; version: number; taskId: string;
  source: { hash: string; measurement: { value: string } };
  item: { due_on: string }; items: unknown[]; tasks: unknown[];
}
interface Prepared {
  work: { version: number; follow_up_on: string; state: string };
  sourceHash: string; patientIdentityHash: string; accountsHash: string;
  releases: Array<{ read_at: string | null }>; history: unknown[];
}
interface Listed<T> { items: T[] }
interface InboxRow { id: string; kind: string; due_date: string | null }

describe('clinical completion — restricted database', { skip: !process.env.DATABASE_URL }, () => {
  let db: typeof import('../../db.js'), cases: typeof import('./care-cases.js'), communication: typeof import('./result-communication.js'), results: typeof import('./results.js'), catalog: typeof import('./care-catalog.js');
  const owner = { userId: randomUUID(), email: `${randomUUID()}@test.local` }, other = { userId: randomUUID(), email: `${randomUUID()}@test.local` };
  const patient = randomUUID(), second = randomUUID(), lab = randomUUID(), resultId = randomUUID(), account = randomUUID(), caseId = randomUUID(), itemId = randomUUID();
  let identity: string, hash: string, caseBody: CaseBody, sent: unknown;
  const call = (action: string, body: unknown) => cases.careCaseAction(owner, action, body) as Promise<CaseReply>;
  const prepare = () => communication.resultCommunication(owner, 'prepare', { id: resultId, patientId: patient }) as Promise<Prepared>;
  const comm = (prepared: Prepared, extra = {}) => ({ id: resultId, patientId: patient, version: prepared.work?.version ?? 0, sourceHash: prepared.sourceHash,
    patientIdentityHash: prepared.patientIdentityHash, followUpOn: '2026-01-01', confirmed: true, mutationId: randomUUID(), ...extra });
  before(async () => {
    db = await import('../../db.js'); cases = await import('./care-cases.js'); communication = await import('./result-communication.js'); results = await import('./results.js'); catalog = await import('./care-catalog.js');
    await db.withoutActor(async tx => {
      for (const actor of [owner, other]) await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [actor.userId, actor.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$3,'Synthetic','Completion','1980-01-01'),($2,$3,'Synthetic','Other','1981-01-01')", [patient, second, owner.userId]);
      await tx.query('INSERT INTO public.patient_portal_accounts(id,patient_id,email,is_active) VALUES($1,$2,$3,true)', [account, patient, 'synthetic-portal@test.local']);
      await tx.query("INSERT INTO public.lab_results(id,patient_id,physician_id,patient_name,test_name,value,unit,test_date) VALUES($1,$2,$3,'Synthetic Completion','Synthetic measurement','12','unit','2026-01-01')", [lab, patient, owner.userId]);
    });
    const context = await call('context', { patientId: patient }); identity = context.patientIdentityHash;
    hash = (await results.resultAction(owner, 'source', { patientId: patient, sourceId: lab, kind: 'lab' }) as { hash: string }).hash;
    await results.resultAction(owner, 'start', { id: resultId, patientId: patient, kind: 'lab', sourceId: lab, sourceHash: hash, version: 0, mutationId: randomUUID(), confirmed: true });
    await results.resultAction(owner, 'save-response', { id: resultId, patientId: patient, sourceHash: hash, version: 0, mutationId: randomUUID(), body: 'Synthetic clinician-authored response.' });
  });
  after(async () => {
    await db?.withoutActor(async tx => { await tx.query("SET LOCAL app.allow_destructive_purge='on'"); await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [owner.userId]); await tx.query('DELETE FROM public.users WHERE id=ANY($1)', [[owner.userId, other.userId]]); });
    await db?.pool.end(); if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });
  it('requires result review and current saved wording, identity and portal roster', async () => {
    let p = await prepare();
    await assert.rejects(communication.resultCommunication(owner, 'send', comm(p, { draftVersion: 1, accountsHash: p.accountsHash })), { status: 409 });
    await results.resultAction(owner, 'advance', { id: resultId, patientId: patient, sourceHash: hash, version: 1, state: 'reviewed', mutationId: randomUUID(), confirmed: true });
    p = await prepare();
    for (const patch of [{ confirmed: false }, { patientIdentityHash: '0'.repeat(64) }, { draftVersion: 9 }, { accountsHash: '0'.repeat(64) }]) {
      await assert.rejects(communication.resultCommunication(owner, 'send', comm(p, { draftVersion: 1, accountsHash: p.accountsHash, ...patch })));
    }
    const request = comm(p, { draftVersion: 1, accountsHash: p.accountsHash });
    sent = await communication.resultCommunication(owner, 'send', request);
    assert.deepEqual(await communication.resultCommunication(owner, 'send', request), sent);
    const after = await prepare(); assert.equal(after.releases.length, 1); assert.equal(after.releases[0]?.read_at, null);
    assert.equal((await results.resultAction(owner, 'read', { id: resultId, patientId: patient }) as { item: { state: string } }).item.state, 'reviewed');
    await assert.rejects(communication.resultCommunication(owner, 'send', comm(after, { draftVersion: 1, accountsHash: after.accountsHash })), { status: 409 });
    await assert.rejects(communication.resultCommunication(other, 'prepare', { id: resultId, patientId: patient }), { status: 404 });
    await assert.rejects(communication.resultCommunication(owner, 'prepare', { id: resultId, patientId: second }), { status: 404 });
  });
  it('records contacts and follow-up without making clinical completion claims', async () => {
    const p = await prepare();
    await assert.rejects(communication.resultCommunication(owner, 'contact', comm(p, { outcome: 'No answer' })), { status: 400 });
    await communication.resultCommunication(owner, 'contact', comm(p, { outcome: 'Called; no answer. No message left.', disposition: 'attempted', occurredAt: '2026-01-01T12:00:00Z' }));
    const current = await prepare(); assert.equal(current.work.follow_up_on, '2026-01-01'); assert.equal(current.history.length, 2);
    const { inboxAction } = await import('./inbox.js');
    const inbox = await inboxAction(owner, 'list', { daily: true, overdueOnly: true }) as Listed<InboxRow>;
    assert.ok(inbox.items.some((item) => item.id === resultId && item.kind === 'result'));
    await communication.resultCommunication(owner, 'resolve', comm(current, { outcome: 'Contact follow-up documented separately.' }));
    assert.equal((await prepare()).work.state, 'resolved');
    assert.equal((await results.resultAction(owner, 'read', { id: resultId, patientId: patient }) as { item: { state: string } }).item.state, 'reviewed');
  });
  it('persists all four workspace kinds with source checks, concurrency and idempotency', async () => {
    const source = (await call('source', { patientId: patient, kind: 'lab', id: lab })).source;
    const payload = { sources: [{ id: lab, kind: 'lab', hash: source.hash }], notes: 'Synthetic follow-up notes.',
      details: { date: '2026-01-01', medication: '', dose: '', pharmacy: '', destination: '', requirementSource: '', verifiedOn: null, decision: 'pending', decisionReason: '' },
      items: [{ id: itemId, category: 'investigation', text: 'Confirm planned follow-up.', sourceId: lab, quote: 'Synthetic measurement', decision: 'accept', responsible: 'Ordering clinician', dueOn: '2099-01-01', outcome: '' }] };
    caseBody = { id: caseId, patientId: patient, kind: 'discharge', title: 'Synthetic discharge review', state: 'open', dueOn: '2026-01-01', payload, version: 0, patientIdentityHash: identity, confirmed: true, mutationId: randomUUID() };
    const first = await call('save', caseBody); assert.equal(first.version, 1); assert.deepEqual(await call('save', caseBody), first);
    await assert.rejects(call('save', { ...caseBody, title: 'Different retry payload' }), { status: 409 });
    await assert.rejects(call('save', { ...caseBody, mutationId: randomUUID() }), { status: 409 });
    await assert.rejects(cases.careCaseAction(other, 'read', { id: caseId, patientId: patient }), { status: 404 });
    await assert.rejects(call('read', { id: caseId, patientId: second }), { status: 404 });
    assert.equal((await call('read', { id: caseId, patientId: patient })).item.due_on, '2026-01-01');
    for (const kind of ['renewal', 'condition', 'referral']) {
      const id = randomUUID();
      await call('save', { ...caseBody, kind, id, dueOn: '2099-12-01', mutationId: randomUUID(), payload: { ...payload, items: kind === 'condition' ? payload.items : [] } });
      assert.equal((await call('read', { id, patientId: patient })).item.due_on, '2099-12-01');
      if (kind === 'condition') {
        const { inboxAction } = await import('./inbox.js');
        const inbox = await inboxAction(owner, 'list', { daily: true, kind: 'care' }) as Listed<InboxRow>;
        assert.equal(inbox.items.find((item) => item.id === id)?.due_date, '2099-01-01');
      }
    }
    assert.equal((await call('list', { patientId: patient })).items.length, 4);
  });
  it('requires real outcomes and prevents removing accepted actions or closing unfinished work', async () => {
    await assert.rejects(call('save', { ...caseBody, version: 1, state: 'closed', mutationId: randomUUID() }), { status: 400 });
    await assert.rejects(call('save', { ...caseBody, version: 1, payload: { ...caseBody.payload, items: [] }, mutationId: randomUUID() }), { status: 409 });
    await assert.rejects(call('save', { ...caseBody, version: 1, payload: { ...caseBody.payload, items: [{ ...caseBody.payload.items[0], quote: 'Invented quote' }] }, mutationId: randomUUID() }), { status: 422 });
    const { inboxAction } = await import('./inbox.js');
    assert.ok((await inboxAction(owner, 'list', { daily: true }) as Listed<InboxRow>).items.some((r) => r.id === caseId && r.kind === 'care'));
  });
  it('creates explicit linked tasks once and suspends them on source changes', async () => {
    const request = { id: caseId, patientId: patient, version: 1, itemId, patientIdentityHash: identity, confirmed: true, mutationId: randomUUID() };
    const task = await call('link-task', request); assert.deepEqual(await call('link-task', request), task);
    const current = () => db.withActor(owner, async tx => (await tx.query('SELECT public.clinic_link_current($1) AS ok', [task.taskId])).rows[0].ok);
    assert.equal(await current(), true);
    await db.withActor(owner, tx => tx.query("UPDATE public.lab_results SET value='13' WHERE id=$1", [lab]));
    assert.equal(await current(), false);
    await assert.rejects(call('save', { ...caseBody, version: 1, mutationId: randomUUID() }), { status: 409 });
    await assert.rejects(call('link-task', { ...request, mutationId: randomUUID() }), { status: 409 });
    const source = (await call('source', { id: lab, kind: 'lab', patientId: patient })).source;
    caseBody = { ...caseBody, version: 1, mutationId: randomUUID(), payload: { ...caseBody.payload, sources: [{ id: lab, kind: 'lab', hash: source.hash }] } };
    await call('save', caseBody); assert.equal(await current(), false);
    await call('link-task', { ...request, version: 2, mutationId: randomUUID() }); assert.equal(await current(), true);
    assert.equal((await call('read', { id: caseId, patientId: patient })).tasks.length, 1);
  });
  it('paginates catalogs and keeps versions immutable and owner-scoped', async () => {
    const entry = { id: randomUUID(), previousId: null, kind: 'referral', name: 'Synthetic destination', sourceUrl: 'https://example.org/requirements', revision: 'Test revision 1', verifiedOn: '2026-01-01', templateId: null, requirements: ['Attach reviewed report.'], confirmed: true };
    await catalog.careCatalogAction(owner, 'save', entry); await catalog.careCatalogAction(owner, 'save', entry);
    assert.equal((await catalog.careCatalogAction(other, 'list', { kind: 'referral' }) as Listed<unknown>).items.length, 0);
    await assert.rejects(catalog.careCatalogAction(owner, 'save', { ...entry, sourceUrl: 'javascript:alert(1)' }), { status: 400 });
    await assert.rejects(catalog.careCatalogAction(owner, 'save', { ...entry, id: randomUUID(), verifiedOn: '2999-01-01' }), { status: 400 });
    const next = { ...entry, id: randomUUID(), previousId: entry.id, revision: 'Test revision 2' }; await catalog.careCatalogAction(owner, 'save', next);
    assert.equal((await catalog.careCatalogAction(owner, 'list', { kind: 'referral' }) as Listed<{ revision: string }>).items[0]?.revision, 'Test revision 2');
    await assert.rejects(catalog.careCatalogAction(owner, 'save', { ...next, id: randomUUID() }), { status: 409 });
    await catalog.careCatalogAction(owner, 'withdraw', { id: next.id, confirmed: true });
    assert.equal((await catalog.careCatalogAction(owner, 'list', { kind: 'referral' }) as Listed<unknown>).items.length, 0);
  });
  it('compares only the exact patient/template and blocks withdrawn templates without deleting archived copies', async () => {
    const { pdfAction } = await import('./pdf-service.js');
    const blank = await PDFDocument.create(), page = blank.addPage([612,792]);
    blank.getForm().createTextField('name').addToPage(page,{x:50,y:700,width:350,height:30});
    blank.getForm().createTextField('opinion').addToPage(page,{x:50,y:600,width:350,height:50});
    const templateId=randomUUID(),copyId=randomUUID(),catalogId=randomUUID();
    const fields=[{name:'name',label:'Name',answerKind:'factual',required:true},{name:'opinion',label:'Opinion',answerKind:'judgment',required:false}];
    await pdfAction(owner,'save',{id:templateId,name:'Synthetic blank',original:Buffer.from(await blank.save()).toString('base64'),fields,blankConfirmed:true});
    await catalog.careCatalogAction(owner,'save',{id:catalogId,previousId:null,kind:'form',name:'Synthetic mapped form',sourceUrl:'https://example.org/blank',revision:'test',verifiedOn:'2026-01-01',templateId,requirements:[],confirmed:true});
    const request={id:copyId,patientId:patient,templateId,answers:{name:'Synthetic Patient',opinion:'Historical opinion'},reviewed:['name','opinion'],approved:true};
    const exported=await pdfAction(owner,'export',request) as { pdfBase64: string; sha256: string };
    const reopened=await PDFDocument.load(Buffer.from(exported.pdfBase64,'base64'));
    assert.equal(reopened.getForm().getTextField('name').getText(),'Synthetic Patient');
    const compared=await catalog.careCatalogAction(owner,'compare-form',{patientId:patient,templateId,copyId}) as { fields: Array<{ prior: string; answerKind: string }> };
    assert.equal(compared.fields[0]?.prior,'Synthetic Patient');assert.equal(compared.fields[1]?.answerKind,'judgment');
    await assert.rejects(catalog.careCatalogAction(owner,'compare-form',{patientId:second,templateId,copyId}),{status:404});
    await assert.rejects(catalog.careCatalogAction(other,'compare-form',{patientId:patient,templateId,copyId}),{status:404});
    await catalog.careCatalogAction(owner,'withdraw',{id:catalogId,confirmed:true});
    await assert.rejects(pdfAction(owner,'export',{...request,id:randomUUID()}),{status:409});
    assert.equal((await pdfAction(owner,'reexport',{id:copyId,patientId:patient}) as { sha256: string }).sha256,exported.sha256);
  });
  it('includes retained workflow records in scoped patient export without retry payloads', async () => {
    const { collectPatientExport } = await import('../patient-export-data.js');
    const data = await db.withActor(owner, tx => collectPatientExport(tx, owner.userId, patient)) as unknown as { care_cases: unknown[]; result_message_releases: unknown[]; care_case_tasks: unknown[]; workflow_history: unknown };
    assert.equal(data.care_cases.length, 4); assert.equal(data.result_message_releases.length, 1);
    assert.equal(data.care_case_tasks.length, 1);
    assert.equal(JSON.stringify(data.workflow_history).includes('request_hash'), false);
    assert.equal((await db.withActor(other, tx => tx.query('SELECT id FROM public.care_cases WHERE patient_id=$1', [patient]))).rowCount, 0);
  });
  it('represents absent numeric results without crashing condition history', async () => {
    await db.withActor(owner,tx=>tx.query('UPDATE public.lab_results SET value=NULL WHERE id=$1',[lab]));
    const source=(await call('source',{patientId:patient,id:lab,kind:'lab'})).source;
    assert.equal(source.measurement.value,'');
  });
});
