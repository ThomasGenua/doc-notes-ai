import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer,type Server} from 'node:http';
import type {CareSource} from './care-cases.js';
describe('care draft extraction — restricted database and local model stub',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),cases:typeof import('./care-cases.js'),drafts:typeof import('./care-drafts.js'),config:typeof import('../../config.js')['config'];
  let storage:Server,gateway:Server,identity:string,report:CareSource,referral:CareSource,note:CareSource;
  let requests=0,disclosures=0,providerStatus=200,providerOutput:unknown,received:unknown,hook:(()=>Promise<void>)|undefined;
  const owner={userId:randomUUID(),email:`${randomUUID()}@test.local`},other={userId:randomUUID(),email:`${randomUUID()}@test.local`};
  const patient=randomUUID(),second=randomUUID(),document=randomUUID(),refId=randomUUID(),noteId=randomUUID(),unsignedId=randomUUID();
  const objectKey=`${owner.userId}/${document}.pdf`,etag='"synthetic-draft-report"';
  const question='Please address the synthetic concern.',answer='The synthetic concern was discussed. No procedure was performed.',choice='We deferred the synthetic option.';
  const decision={decisions:[{choice,rationale:null,alternatives:null,patientPreference:null,revisitWhen:null}]};
  const reference=({id,kind,hash}:CareSource)=>({id,kind,hash});
  const request=(kind:'decision'|'consultation'='decision')=>({patientId:patient,patientIdentityHash:identity,kind,sources:(kind==='decision'?[note]:[referral,report]).map(reference),confirmed:true});
  const generate=(body:unknown=request())=>drafts.careDraftAction(owner,'generate',body);
  const consent=(action:'granted'|'withdrawn')=>db.withActor(owner,tx=>tx.query("INSERT INTO public.patient_ai_consent_events(physician_id,patient_id,recorded_by,action,consent_kind,notice_version,notice_text,gateway_host,boundary_acknowledged) VALUES($1,$2,$1,$3,$4,'2026-08-24','Synthetic test consent','127.0.0.1',true)",[owner.userId,patient,action,action==='granted'?'cross-border':null]));
  const replaceText=(text:string,state='approved')=>db.withoutActor(async tx=>{await tx.query("SET LOCAL app.document_text_write='on'");await tx.query("UPDATE public.document_text_reviews SET pages=$2::jsonb,state=$3,reviewed_at=CASE WHEN $3='approved' THEN now() ELSE NULL END WHERE document_id=$1",[document,JSON.stringify([{page:1,method:'embedded',text,reviewedText:text,included:true,reviewed:true}]),state]);});
  const refresh=async()=>{identity=((await cases.careCaseAction(owner,'context',{patientId:patient})) as {patientIdentityHash:string}).patientIdentityHash;for(const [id,kind] of [[document,'document'],[refId,'referral'],[noteId,'note']] as const){const s=((await cases.careCaseAction(owner,'source',{patientId:patient,id,kind})) as {source:CareSource}).source;if(kind==='document')report=s;else if(kind==='referral')referral=s;else note=s;}};
  before(async()=>{
    storage=createServer((req,res)=>{if(!new URL(req.url??'','http://localhost').pathname.endsWith(objectKey)){res.writeHead(404);res.end();return;}res.writeHead(200,{ETag:etag,'Content-Length':1,'Content-Type':'application/pdf'});res.end(req.method==='HEAD'?undefined:'x');});
    await new Promise<void>(resolve=>storage.listen(0,'127.0.0.1',resolve));process.env.S3_ENDPOINT=`http://127.0.0.1:${(storage.address() as {port:number}).port}`;process.env.AWS_ACCESS_KEY_ID='synthetic';process.env.AWS_SECRET_ACCESS_KEY='synthetic';
    gateway=createServer(async(req,res)=>{try{requests++;let body='';for await(const chunk of req)body+=chunk;received=JSON.parse(body);
      const audit=await db.withoutActor(tx=>tx.query("SELECT count(*)::int AS n FROM public.audit_logs WHERE physician_id=$1 AND patient_id=$2 AND action='disclose' AND table_name LIKE 'ai:care-draft:%'",[owner.userId,patient]));disclosures=audit.rows[0].n;
      const action=hook;hook=undefined;if(action)await action();res.writeHead(providerStatus,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(providerOutput)}}]}));
    }catch{res.writeHead(500);res.end();}});
    await new Promise<void>(resolve=>gateway.listen(0,'127.0.0.1',resolve));process.env.AI_GATEWAY_URL=`http://127.0.0.1:${(gateway.address() as {port:number}).port}/v1/chat/completions`;process.env.AI_GATEWAY_API_KEY='synthetic-local-only';process.env.AI_CARE_DRAFTS_ENABLED='true';
    db=await import('../../db.js');cases=await import('./care-cases.js');drafts=await import('./care-drafts.js');config=(await import('../../config.js')).config;config.AI_GATEWAY_RESIDES_IN_CANADA=false;
    await db.withoutActor(async tx=>{for(const actor of [owner,other])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[actor.userId,actor.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$3,'Synthetic','Draft','1980-01-01'),($2,$3,'Synthetic','Other','1981-01-01')",[patient,second,owner.userId]);
      await tx.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic Draft',$4,'approved',now(),$2)",[noteId,owner.userId,patient,choice]);
      await tx.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status) VALUES($1,$2,$3,'Synthetic Draft',$4,'draft')",[unsignedId,owner.userId,patient,choice]);
      await tx.query("INSERT INTO public.referrals(id,physician_id,patient_id,patient_name,specialist_name,specialty,reason,status) VALUES($1,$2,$3,'Synthetic Draft','Synthetic specialist','Synthetic',$4,'pending')",[refId,owner.userId,patient,question]);
      await tx.query("INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size) VALUES($1,$2,$3,'Synthetic Draft','Synthetic report.pdf',$4,'application/pdf',1)",[document,owner.userId,patient,objectKey]);
      await tx.query("SET LOCAL app.document_text_write='on'");await tx.query("INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at) VALUES($1,$2,$3,$4,$5,'en','approved',$6::jsonb,now())",[document,owner.userId,patient,objectKey,etag,JSON.stringify([{page:1,method:'embedded',text:answer,reviewedText:answer,included:true,reviewed:true}])]);
    });await refresh();providerOutput=decision;
  });
  after(async()=>{for(const s of [storage,gateway])if(s)await new Promise<void>(resolve=>s.close(()=>resolve()));await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.patients WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner.userId,other.userId]]);});await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();});
  it('uses a restricted RLS role and denies other clinicians, wrong charts, stale identities and unsigned notes before disclosure',async()=>{
    const role=(await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
    await assert.rejects(drafts.careDraftAction(other,'generate',request()),{status:404});
    for(const body of [{...request(),patientId:second},{...request(),patientIdentityHash:'0'.repeat(64)},{...request(),sources:[{...reference(note),hash:'0'.repeat(64)}]},{...request(),sources:[{...reference(note),id:unsignedId}]}])await assert.rejects(generate(body));
    assert.equal(requests,0);
  });
  it('requires current consent and a production data-boundary assessment',async()=>{
    await assert.rejects(generate(),{status:403});await consent('granted');const mode=config.NODE_ENV,ack=config.AI_DATA_BOUNDARY_ACKNOWLEDGED;
    try{config.NODE_ENV='production';config.AI_DATA_BOUNDARY_ACKNOWLEDGED=false;await assert.rejects(generate(),{status:503});}finally{config.NODE_ENV=mode;config.AI_DATA_BOUNDARY_ACKNOWLEDGED=ack;}
    assert.equal(requests,0);
  });
  it('commits disclosure before sending only selected sources; generation and verification write no care case',async()=>{
    const result=await generate();assert.deepEqual(result,{proposals:decision});assert.equal(disclosures,requests);
    const wire=received as {messages:Array<{content:string}>;model:string};assert.equal(wire.model,'google/gemini-2.5-flash');const sent=JSON.parse(wire.messages[1]!.content).sources;assert.deepEqual(sent.map((s:{id:string})=>s.id),[noteId]);assert.equal(sent[0].content.includes(choice),true);
    assert.deepEqual(await drafts.careDraftAction(owner,'verify',request()),{current:true});
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT count(*)::int AS n FROM public.care_cases WHERE patient_id=$1',[patient]))).rows[0].n,0);
  });
  it('returns consultation candidates but never closes the referral',async()=>{
    providerOutput={questions:[{referralQuote:question,reportQuote:answer}]};assert.deepEqual(await generate(request('consultation')),{proposals:providerOutput});
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT status FROM public.referrals WHERE id=$1',[refId]))).rows[0].status,'pending');
  });
  it('rejects changed identity and revoked consent after a response, including apply-time verification',async()=>{
    providerOutput=decision;hook=()=>db.withoutActor(async tx=>{await tx.query("UPDATE public.patients SET last_name='Changed' WHERE id=$1",[patient]);});await assert.rejects(generate(),{status:409});await refresh();
    hook=async()=>{await consent('withdrawn');};await assert.rejects(generate(),{status:403});await assert.rejects(drafts.careDraftAction(owner,'verify',request()),{status:403});await consent('granted');
  });
  it('rejects report revisions or withdrawn approval during generation and stale apply checks',async()=>{
    providerOutput={questions:[{referralQuote:question,reportQuote:answer}]};const old=request('consultation');hook=()=>replaceText(`${answer} Revised source.`);await assert.rejects(generate(old),{status:409});await assert.rejects(drafts.careDraftAction(owner,'verify',old),{status:409});await refresh();
    hook=()=>replaceText(answer,'draft');await assert.rejects(generate(request('consultation')));await replaceText(answer);await refresh();
  });
  it('fails closed on invented output and provider failure while retaining disclosure',async()=>{
    providerOutput={decisions:[{...decision.decisions[0],choice:'Invented decision.'}]};await assert.rejects(generate(),{status:422});providerOutput=decision;providerStatus=500;
    try{await assert.rejects(generate(),{status:502});assert.equal(disclosures,requests);}finally{providerStatus=200;}
  });
  it('refuses oversized records before network I/O without silent truncation',async()=>{
    await replaceText('x'.repeat(60001));await refresh();const before=requests;await assert.rejects(generate({...request(),sources:[reference(report)]}),{status:413});assert.equal(requests,before);
  });
  it('gates bulk workbench suggestions, discloses only selected sources, and rechecks consent and revisions',async()=>{
    const {workbenchDraftAction}=await import('./workbench-drafts.js');
    await replaceText(answer);await refresh();
    const request=()=>({patientId:patient,patientIdentityHash:identity,sources:[note,report].map(reference),confirmed:true});
    const generate=()=>workbenchDraftAction(owner,'generate',request());
    const before=requests;config.AI_WORKBENCH_DRAFTS_ENABLED=false;await assert.rejects(generate(),{status:503});assert.equal(requests,before);
    config.AI_WORKBENCH_DRAFTS_ENABLED=true;
    try{
      await assert.rejects(workbenchDraftAction(other,'generate',request()),{status:404});
      await assert.rejects(workbenchDraftAction(owner,'generate',{...request(),patientIdentityHash:'0'.repeat(64)}),{status:409});
      await assert.rejects(workbenchDraftAction(owner,'generate',{...request(),sources:[{...reference(note),id:unsignedId}]}));assert.equal(requests,before);
      providerOutput={rows:[{sourceId:noteId,category:'treatment',quote:choice},{sourceId:document,category:'response',quote:answer}]};assert.deepEqual(await generate(),{proposals:providerOutput});
      const sent=JSON.parse((received as {messages:{content:string}[]}).messages[1]!.content).sources;assert.deepEqual(sent.map((s:{id:string})=>s.id),[noteId,document]);
      assert.equal((await db.withoutActor(tx=>tx.query("SELECT count(*)::int AS n FROM public.audit_logs WHERE physician_id=$1 AND table_name='ai:workbench-draft' AND action='disclose'",[owner.userId]))).rows[0].n,1);
      assert.deepEqual(await workbenchDraftAction(owner,'verify',request()),{current:true});
      hook=async()=>{await consent('withdrawn');};await assert.rejects(generate(),{status:403});await assert.rejects(workbenchDraftAction(owner,'verify',request()),{status:403});await consent('granted');
      hook=()=>replaceText(answer+' Source revision.');await assert.rejects(generate(),{status:409});await refresh();
      hook=()=>replaceText(answer,'draft');await assert.rejects(generate());await replaceText(answer);await refresh();
      providerOutput={rows:[{sourceId:noteId,category:'problem',quote:'Invented diagnosis.'}]};await assert.rejects(generate(),{status:422});
      assert.equal((await db.withActor(owner,tx=>tx.query('SELECT count(*)::int AS n FROM public.clinical_workbenches WHERE patient_id=$1',[patient]))).rows[0].n,0);
    }finally{config.AI_WORKBENCH_DRAFTS_ENABLED=false;}
  });
});
