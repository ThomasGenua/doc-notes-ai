import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer,type Server} from 'node:http';
import type {z} from 'zod';
import type {carePayload,CareSource} from './care-cases.js';
type Payload=z.infer<typeof carePayload>;
interface Reply {patientIdentityHash:string;source:CareSource;version:number;item:{payload:Payload|null};stale:string[];unavailable:boolean;history:unknown[];items:Array<{id:string}>}
describe('decision and consultation review — restricted database',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),cases:typeof import('./care-cases.js'),storage:Server,identity:string,report:CareSource,ref:CareSource;
  const owner={userId:randomUUID(),email:`${randomUUID()}@test.local`},other={userId:randomUUID(),email:`${randomUUID()}@test.local`};
  const patient=randomUUID(),second=randomUUID(),referral=randomUUID(),document=randomUUID(),memoryId=randomUUID(),consultId=randomUUID(),questionId=randomUUID();
  const objectKey=`${owner.userId}/${document}.pdf`,etag='"synthetic-consultation-report"';
  const question='Please address the synthetic question.',answer='The synthetic report addresses this question.';
  const call=(actor:typeof owner,action:string,body:unknown)=>cases.careCaseAction(actor,action,body) as Promise<Reply>;
  const base=():Payload=>({sources:[],notes:'Synthetic clinician review.',details:{date:null,medication:'',dose:'',pharmacy:'',destination:'',requirementSource:'',verifiedOn:null,decision:'pending',decisionReason:''},items:[]});
  const memory=():Payload=>({...base(),decisionMemory:{choice:'Defer the synthetic option.',rationale:'Actual clinician-recorded reason.',alternatives:'Not discussed',patientPreference:'Not recorded',revisitWhen:'Review at next appointment.',sourceId:null,quote:''}});
  const consult=():Payload=>({...base(),sources:[ref,report].map(({id,kind,hash})=>({id,kind,hash})),consultation:{referralId:referral,reportId:document,questions:[{id:questionId,question,referralQuote:question,coverage:'answered',reportQuote:answer,assessment:'Clinician assessed that this answers the question.',followupItemId:null}]}});
  const request=(id:string,kind:string,payload:Payload,version=0)=>({id,patientId:patient,kind,title:'Synthetic reviewed workspace',state:'open',dueOn:'2020-01-01',version,payload,patientIdentityHash:identity,confirmed:true,mutationId:randomUUID()});
  before(async()=>{
    storage=createServer((req,res)=>{if(!new URL(req.url??'','http://localhost').pathname.endsWith(objectKey)){res.writeHead(404);res.end();return;}res.writeHead(200,{ETag:etag,'Content-Length':1,'Content-Type':'application/pdf'});res.end(req.method==='HEAD'?undefined:'x');});
    await new Promise<void>(resolve=>storage.listen(0,'127.0.0.1',resolve));process.env.S3_ENDPOINT=`http://127.0.0.1:${(storage.address() as {port:number}).port}`;process.env.AWS_ACCESS_KEY_ID='synthetic';process.env.AWS_SECRET_ACCESS_KEY='synthetic';
    db=await import('../../db.js');cases=await import('./care-cases.js');
    await db.withoutActor(async tx=>{
      for(const actor of [owner,other])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[actor.userId,actor.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$3,'Synthetic','Decision','1980-01-01'),($2,$3,'Synthetic','Other','1981-01-01')",[patient,second,owner.userId]);
      await tx.query("INSERT INTO public.referrals(id,physician_id,patient_id,patient_name,specialist_name,specialty,reason,status) VALUES($1,$2,$3,'Synthetic Decision','Synthetic specialist','Synthetic',$4,'pending')",[referral,owner.userId,patient,question]);
      await tx.query("INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size) VALUES($1,$2,$3,'Synthetic Decision','Synthetic consultation.pdf',$4,'application/pdf',1)",[document,owner.userId,patient,objectKey]);
      await tx.query("SET LOCAL app.document_text_write='on'");await tx.query("INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at) VALUES($1,$2,$3,$4,$5,'en','approved',$6::jsonb,now())",[document,owner.userId,patient,objectKey,etag,JSON.stringify([{page:1,method:'embedded',text:answer,reviewedText:answer,included:true,reviewed:true}])]);
    });
    identity=(await call(owner,'context',{patientId:patient})).patientIdentityHash;
    ref=(await call(owner,'source',{patientId:patient,id:referral,kind:'referral'})).source;
    report=(await call(owner,'source',{patientId:patient,id:document,kind:'document'})).source;
  });
  after(async()=>{if(storage)await new Promise<void>(resolve=>storage.close(()=>resolve()));await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.patients WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner.userId,other.userId]]);});await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();});
  it('tracks Ontario coverage only after explicit save, requires a letter for decisions and surfaces an earlier renewal in the daily inbox',async()=>{
    const id=randomUUID(),payload=base();
    payload.eap={din:'00123456',product:'Synthetic 10 mg tab',status:'preparing',nextAction:'Check for a synthetic response',recordedOn:null,externalRef:'',letterId:null,quote:'',expiresOn:null,renewOn:null};
    const req=(version:number)=>({...request(id,'eap',payload,version),dueOn:'2099-01-01'});
    await assert.rejects(call(other,'save',req(0)),{status:404});
    const first=req(0);assert.equal((await call(owner,'save',first)).version,1);assert.equal((await call(owner,'save',first)).version,1);
    payload.eap.status='submitted';payload.eap.recordedOn='2020-01-01';
    await assert.rejects(call(owner,'save',req(1)),{status:400});
    payload.eap.externalRef='Synthetic external receipt';await call(owner,'save',req(1));
    payload.eap.status='approved';payload.eap.expiresOn='2099-01-01';payload.eap.renewOn='2020-01-02';
    await assert.rejects(call(owner,'save',req(2)),{status:422});
    payload.sources=[{kind:report.kind,id:report.id,hash:report.hash}];payload.eap.letterId=report.id;payload.eap.quote=answer;
    await call(owner,'save',req(2));await assert.rejects(call(owner,'save',req(2)),{status:409});
    const {inboxAction}=await import('./inbox.js');const page=await inboxAction(owner,'list',{daily:true,kind:'care',overdueOnly:true}) as {items:{id:string;due_date:string}[]};
    assert.equal(page.items.find(i=>i.id===id)?.due_date,'2020-01-02');
    payload.eap.din='00123457';await assert.rejects(call(owner,'save',req(3)),{status:409});
  });
  it('requires RLS, owner, current patient identity and a review date',async()=>{
    const role=(await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
    const body=request(memoryId,'decision',memory());await assert.rejects(call(other,'save',body),{status:404});
    await assert.rejects(call(owner,'save',{...body,patientIdentityHash:'0'.repeat(64)}),{status:409});
    await assert.rejects(call(owner,'save',{...body,dueOn:null}),{status:400});
    await call(owner,'save',body);assert.equal((await call(owner,'save',body)).version,1);
    await assert.rejects(call(owner,'save',{...body,title:'Changed retry'}),{status:409});
    await assert.rejects(call(owner,'read',{id:memoryId,patientId:second}),{status:404});
    await assert.rejects(call(other,'read',{id:memoryId,patientId:patient}),{status:404});
  });
  it('retains decision revisions, rejects stale saves and surfaces due decisions',async()=>{
    const payload=memory();payload.decisionMemory!.rationale='New explicitly recorded reasoning.';
    await call(owner,'save',request(memoryId,'decision',payload,1));
    await assert.rejects(call(owner,'save',request(memoryId,'decision',memory(),1)),{status:409});
    const detail=await call(owner,'read',{id:memoryId,patientId:patient});assert.equal(detail.history.length,2);
    assert.ok(JSON.stringify(detail.history).includes('Actual clinician-recorded reason.'));
    assert.ok((await call(owner,'list',{patientId:patient,kind:'decision'})).items.some(i=>i.id===memoryId));
    const {inboxAction}=await import('./inbox.js');const inbox=await inboxAction(owner,'list',{daily:true,kind:'care',overdueOnly:true}) as {items:Array<{id:string}>};assert.ok(inbox.items.some(i=>i.id===memoryId));
  });
  it('binds original questions and exact report evidence without changing referral state',async()=>{
    const wrong=consult();wrong.sources[1]!.hash='0'.repeat(64);await assert.rejects(call(owner,'save',request(consultId,'consultation',wrong)),{status:409});
    const invented=consult();invented.consultation!.questions[0]!.reportQuote='Invented answer';await assert.rejects(call(owner,'save',request(consultId,'consultation',invented)),{status:422});
    await call(owner,'save',request(consultId,'consultation',consult()));
    const status=(await db.withActor(owner,tx=>tx.query('SELECT status FROM public.referrals WHERE id=$1',[referral]))).rows[0].status;assert.equal(status,'pending');
    const removed=consult();removed.consultation!.questions=[{...removed.consultation!.questions[0]!,id:randomUUID()}];await assert.rejects(call(owner,'save',request(consultId,'consultation',removed,1)),{status:409});
  });
  it('blocks stale report updates and does not close a partial-answer review without reconciliation',async()=>{
    const partial=consult();partial.consultation!.questions[0]!.coverage='partial';
    await assert.rejects(call(owner,'save',{...request(consultId,'consultation',partial,1),state:'closed'}),{status:400});
    await db.withoutActor(async tx=>{await tx.query("SET LOCAL app.document_text_write='on'");await tx.query("UPDATE public.document_text_reviews SET pages=$2::jsonb WHERE document_id=$1",[document,JSON.stringify([{page:1,method:'embedded',text:answer,reviewedText:`${answer} Additional reviewed text.`,included:true,reviewed:true}])]);});
    const detail=await call(owner,'read',{id:consultId,patientId:patient});assert.ok(detail.stale.includes(document));
    await assert.rejects(call(owner,'save',request(consultId,'consultation',consult(),1)),{status:409});
    report=(await call(owner,'source',{patientId:patient,id:document,kind:'document'})).source;
    await call(owner,'save',{...request(consultId,'consultation',consult(),1),state:'closed'});
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT status FROM public.referrals WHERE id=$1',[referral]))).rows[0].status,'pending');
  });
  it('exports reviewed reasoning and questions, and denies generic direct writes',async()=>{
    await assert.rejects(db.withActor(owner,tx=>tx.query("UPDATE public.care_cases SET title='Bypass' WHERE id=$1",[memoryId])));
    const {collectPatientExport}=await import('../patient-export-data.js');const data=await db.withActor(owner,tx=>collectPatientExport(tx,owner.userId,patient));
    assert.ok(JSON.stringify(data).includes('New explicitly recorded reasoning.'));assert.ok(JSON.stringify(data).includes('Clinician assessed that this answers the question.'));
  });
  it('withholds copied answer and decision content when linked report becomes unavailable',async()=>{
    const linkedMemory=memory();linkedMemory.sources=[{id:report.id,kind:report.kind,hash:report.hash}];
    linkedMemory.decisionMemory!.sourceId=report.id;linkedMemory.decisionMemory!.quote=answer;
    await call(owner,'save',request(memoryId,'decision',linkedMemory,2));
    await db.withoutActor(async tx=>{await tx.query("SET LOCAL app.document_text_write='on'");await tx.query("UPDATE public.document_text_reviews SET state='draft',reviewed_at=NULL WHERE document_id=$1",[document]);});
    for(const id of [consultId,memoryId]){const detail=await call(owner,'read',{id,patientId:patient});assert.equal(detail.unavailable,true);assert.equal(detail.item.payload,null);assert.equal(detail.history.length,0);}
  });
});
