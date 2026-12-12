import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

describe('signed-note billing review', { skip: !process.env.DATABASE_URL || !process.env.JWT_SIGNING_KEY }, () => {
  const owner = randomUUID(), outsider = randomUUID(), clinic = randomUUID(), patient = randomUUID(), note = randomUUID(), draft = randomUUID();
  const source = 'Discussed right wrist pain.';
  const review = { date:'2026-02-28',pos:'11',codes:[
    {system:'ICD-10-CM',code:'M25.531',quote:'right wrist pain'},
    {system:'CPT',code:'99213',quote:'Discussed right wrist pain',units:2,modifiers:['25']},
  ] };
  let db: typeof import('../db.js'), app: Server, base: string, ownerToken: string, otherToken: string;
  function call(token: string, id: string, method = 'GET', body?: unknown, suffix = '') {
    return fetch(base + '/us-billing/notes/' + id + suffix, { method,headers:{authorization:'Bearer ' + token,'content-type':'application/json'},
      ...(body === undefined ? {} : {body: JSON.stringify(body)}) });
  }
  before(async () => {
    process.env.ENABLE_US_BILLING = '1';
    db = await import('../db.js');
    const { buildApp } = await import('../app.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    app=createServer(buildApp()); await new Promise<void>(r=>app.listen(0,'127.0.0.1',r));
    base='http://127.0.0.1:' + (app.address() as {port:number}).port;
    await db.withoutActor(async tx => {
      for (const id of [owner,outsider]) {
        await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES ($1,$2,now())',[id,id+'@test.invalid']);
        await tx.query("INSERT INTO public.gptdoc_subscriptions(user_id,plan_key,status) VALUES($1,'pro_monthly','active')",[id]);
      }
      await tx.query("INSERT INTO public.profiles(user_id,full_name,individual_npi) VALUES($1,'Physician','1234567893') ON CONFLICT (user_id) DO UPDATE SET full_name=excluded.full_name,individual_npi=excluded.individual_npi",[owner]);
      await tx.query("INSERT INTO public.practices(id,name,country,npi) VALUES($1,'Test practice','US','1234567893')",[clinic]);
      await tx.query("INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'owner',true),($1,$3,'staff',true)",[clinic,owner,outsider]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$2,'Fixture','One','1990-12-31')",[patient,owner]);
      await tx.query(`INSERT INTO public.patient_notes(id,patient_id,physician_id,patient_name,notes,status)
        VALUES($1,$3,$4,'Fixture One',$5,'approved'),($2,$3,$4,'Fixture One',$5,'draft')`,[note,draft,patient,owner,source]);
    });
    ownerToken=await issueAccessToken({userId:owner,email:owner+'@test.invalid'});
    otherToken=await issueAccessToken({userId:outsider,email:outsider+'@test.invalid'});
  });
  after(async () => {
    delete process.env.ENABLE_US_BILLING;
    if (app) { app.closeAllConnections(); await new Promise<void>(r=>app.close(()=>r())); }
    if (db) await Promise.all([db.pool.end(),db.adminPool !== db.pool ? db.adminPool.end() : Promise.resolve()]);
  });
  it('refuses disabled billing, unsigned notes, and another practice member across all actions', async () => {
    const ontario = await fetch(base + '/billing/ohip/validate', {
      method: 'POST', headers: { authorization: 'Bearer ' + ownerToken, 'content-type': 'application/json' }, body: '{}',
    });
    assert.equal(ontario.status, 404);
    process.env.ENABLE_US_BILLING = '0';
    assert.equal((await call(ownerToken,note)).status,404);
    process.env.ENABLE_US_BILLING = '1';
    assert.equal((await call(ownerToken,draft)).status,404);
    assert.equal((await call(otherToken,note)).status,404);
    assert.equal((await call(otherToken,note,'PUT',{revision:0,review})).status,404);
    assert.equal((await call(otherToken,note,'POST',{revision:1,format:'pdf'},'/export')).status,404);
  });
  it('exports only an explicitly confirmed revision and audits without note text', async () => {
    assert.deepEqual(await (await call(ownerToken,note)).json(),{revision:0,review:null});
    assert.equal((await call(ownerToken,note,'POST',{revision:1,format:'csv'},'/export')).status,409);
    const unsupported = {...review,codes:[{...review.codes[0],quote:'absent from note'}]};
    assert.equal((await call(ownerToken,note,'PUT',{revision:0,review:unsupported})).status,400);
    assert.equal((await call(ownerToken,note,'PUT',{revision:0,review})).status,200);
    assert.equal((await call(ownerToken,note,'PUT',{revision:0,review})).status,409);
    for (const format of ['pdf','csv']) {
      const res = await call(ownerToken,note,'POST',{revision:1,format},'/export');
      assert.equal(res.status,200);
      const exported=await res.json() as { details: { provider_npi: string; date_of_birth: string }; codes: unknown[] };
      assert.equal(exported.details.date_of_birth,'1990-12-31');
      assert.equal(exported.details.provider_npi,'1234567893');
      assert.deepEqual(exported.codes,[{system:'ICD-10-CM',code:'M25.531'},{system:'CPT',code:'99213',modifiers:['25'],units:2}]);
      assert.ok(!JSON.stringify(exported).includes('wrist'));
    }
    const logs=await db.withoutActor(async tx=>(await tx.query("SELECT new_values FROM public.audit_logs WHERE record_id=$1 AND table_name='us_signed_reviews' ORDER BY seq",[note])).rows);
    assert.deepEqual(logs.map(v=>v.new_values.event),['review_opened','clinician_confirmed_codes','download_pdf','download_csv']);
    assert.ok(!JSON.stringify(logs).includes('wrist'));
  });
  it('records visit-specific permission, projected reads and document releases against the owned chart', async () => {
    const headers = {authorization:'Bearer ' + ownerToken,'content-type':'application/json'};
    const visit = randomUUID();
    const boundary = await (await fetch(base+'/ai/boundary',{headers})).json() as {consentKind:string;consentNoticeVersion:string};
    const grant = (token:string) => fetch(base+'/patients/'+patient+'/ai-consent',{method:'POST',headers:{...headers,authorization:'Bearer '+token},
      body:JSON.stringify({action:'granted',expectedKind:boundary.consentKind,expectedNoticeVersion:boundary.consentNoticeVersion,recordingVisitId:visit})});
    assert.equal((await grant(otherToken)).status,404);
    assert.equal((await grant(ownerToken)).status,201);
    const read = await fetch(base+'/data/patients?id=eq.'+patient+'&select=first_name',{headers});
    assert.deepEqual(await read.json(),[{first_name:'Fixture'}]);
    for (const method of ['print','download']) {
      const body=JSON.stringify({noteId:note,method,document:'note'});
      const path=base+'/patients/'+patient+'/note-document-access';
      assert.equal((await fetch(path,{method:'POST',headers:{...headers,authorization:'Bearer '+otherToken},body})).status,404);
      assert.equal((await fetch(path,{method:'POST',headers,body})).status,200);
    }
    const rows=await db.withoutActor(async tx=>(await tx.query(
      "SELECT table_name,record_id,action,new_values FROM public.audit_logs WHERE patient_id=$1 AND actor_id=$2 ORDER BY seq",[patient,owner])).rows);
    assert.ok(rows.some(r=>r.table_name==='visit_recording_consent' && r.record_id===visit));
    assert.ok(rows.some(r=>r.table_name==='patients' && r.record_id===patient && r.action==='view'));
    assert.ok(rows.some(r=>r.new_values?.method==='print'));
    assert.ok(rows.some(r=>r.new_values?.method==='download'));
  });

});
