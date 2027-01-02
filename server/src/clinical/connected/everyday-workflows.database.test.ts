import assert from 'node:assert/strict';
import {after,before,describe,it} from 'node:test';
import {randomUUID} from 'node:crypto';
import {createServer,type Server} from 'node:http';
import type {Settings} from '../../frontdesk/clinic-dial-provider.js';

describe('everyday workflows on restricted local Postgres',{skip:!process.env.DATABASE_ADMIN_URL},()=>{
  const owner={userId:randomUUID(),email:randomUUID()+'@test.invalid'},peer={...owner,userId:randomUUID(),email:randomUUID()+'@test.invalid'};
  const patientId=randomUUID(),other=randomUUID(),msg=randomUUID(),rx=randomUUID(),lab=randomUUID(),result=randomUUID(),practice=randomUUID(),doc=randomUUID();
  const key=owner.userId+'/'+doc+'.pdf',fax='Please clarify the requested directions.',now='2026-02-01T16:00:00.000Z';
  let db:typeof import('../../db.js'),rr:typeof import('./refill-review.js'),com:typeof import('./result-communication.js'),scan:typeof import('./visit-scan.js'),dial:typeof import('../../frontdesk/result-dial.js'),storage:Server;
  let hash='',identity='';
  before(async()=>{
    storage=createServer((req,res)=>{if(!req.url?.endsWith(key)){res.writeHead(404);res.end();return;}res.writeHead(200,{ETag:'"synthetic-refill"', 'Content-Length':1});res.end(req.method==='HEAD'?undefined:'x');});
    await new Promise<void>(ok=>storage.listen(0,'127.0.0.1',ok));process.env.S3_ENDPOINT='http://127.0.0.1:'+(storage.address() as {port:number}).port;process.env.AWS_ACCESS_KEY_ID='local';process.env.AWS_SECRET_ACCESS_KEY='local';
    db=await import('../../db.js');rr=await import('./refill-review.js');com=await import('./result-communication.js');scan=await import('./visit-scan.js');dial=await import('../../frontdesk/result-dial.js');
    await db.withoutActor(async tx=>{
      for(const a of [owner,peer])await tx.query('INSERT INTO public.users(id,email) VALUES($1,$2)',[a.userId,a.email]);
      for(const p of [patientId,other])await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth,phone,preferred_contact_method) VALUES($1,$2,'Synthetic','Review','1980-01-01','+14165550123','phone')",[p,owner.userId]);
      await tx.query("INSERT INTO public.practices(id,name) VALUES($1,'Synthetic practice')",[practice]);
      await tx.query("INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'provider',true)",[practice,owner.userId]);
      await tx.query("INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content) VALUES($1,$2,$3,'patient','Refill Request: Fixture medication','Please check my refill.')",[msg,patientId,owner.userId]);
      await tx.query("INSERT INTO public.prescriptions(id,patient_id,physician_id,patient_name,medication_name,dosage,frequency,status,refills) VALUES($1,$2,$3,'Synthetic','Fixture medication','5 units','daily','active',2)",[rx,patientId,owner.userId]);
      await tx.query("INSERT INTO public.lab_results(id,patient_id,physician_id,patient_name,test_name,value,test_date) VALUES($1,$2,$3,'Synthetic','Fixture result','10','2026-01-01')",[lab,patientId,owner.userId]);
      await tx.query("INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size) VALUES($1,$2,$3,'Synthetic','Pharmacy fax.pdf',$4,'application/pdf',1)",[doc,owner.userId,patientId,key]);
      await tx.query("SET LOCAL app.document_text_write='on'");
      await tx.query("INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at) VALUES($1,$2,$3,$4,$5,'en','approved',$6::jsonb,now())",[doc,owner.userId,patientId,key,'"synthetic-refill"',JSON.stringify([{page:1,method:'ocr',text:fax,reviewedText:fax,included:true,reviewed:true}])]);
    });
    const {readResult,resultAction}=await import('./results.js');hash=(await db.withActor(owner,tx=>readResult(tx,owner,patientId,'lab',lab))).hash;
    const b={id:result,patientId,kind:'lab',sourceId:lab,sourceHash:hash,mutationId:randomUUID(),confirmed:true,version:0};
    await resultAction(owner,'start',b);await resultAction(owner,'advance',{...b,mutationId:randomUUID(),state:'reviewed',version:1});
    const x=await scan.visitScanAction(owner,'prepare',{patientId}) as {identityHash:string};identity=x.identityHash;
  });
  after(async()=>{try{if(db)await db.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.patients WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.practices WHERE id=$1',[practice]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner.userId,peer.userId]]);});}
    finally{storage?.close();await db?.pool.end();if(db&&db.pool!==db.adminPool)await db.adminPool.end();}});
  it('presents real requests beside the chart, rejects changed evidence, and never issues a prescription',async()=>{
    const s={patientId,kind:'portal',sourceId:msg},form={medication:'Fixture medication',dose:'Different directions from chart',pharmacy:'',decision:'clarification',reason:'Clarify this difference with pharmacy.',dueOn:null};
    const prep=async (scope:object)=>(await rr.refillReviewAction(owner,'prepare',scope)) as {request:{content:string};stamp:string;version:number;medications:{dosage:string}[];labs:{value:string}[];form:typeof form|null};
    const p=await prep(s);assert.match(p.request.content,/check my refill/);assert.equal(p.medications[0]?.dosage,'5 units');assert.equal(p.labs[0]?.value,'10');
    await assert.rejects(rr.refillReviewAction(peer,'prepare',s),{status:404});await assert.rejects(prep({...s,patientId:other}),{status:404});
    const make=(stamp:string)=>({...s,stamp,form,version:0,confirmed:true,mutationId:randomUUID()});
    await db.withoutActor(tx=>tx.query("UPDATE public.prescriptions SET dosage='updated' WHERE id=$1",[rx]));
    await assert.rejects(rr.refillReviewAction(owner,'save',make(p.stamp)),{status:409});
    const body=make((await prep(s)).stamp);const saved=await rr.refillReviewAction(owner,'save',body);
    assert.deepEqual(await rr.refillReviewAction(owner,'save',body),saved);assert.equal((await prep(s)).form?.decision,'clarification');
    const faxScope={...s,kind:'document',sourceId:doc},f=await prep(faxScope);assert.match(f.request.content,/clarify/);
    await rr.refillReviewAction(owner,'save',{...make(f.stamp),...faxScope});
    const checked=await prep({...s,kind:'prescription',sourceId:rx});assert.equal(checked.form,null);
    await assert.rejects(rr.refillReviewAction(owner,'save',{...make(checked.stamp),kind:'prescription',sourceId:rx,form:{...form,decision:'prepared'}}),{status:400});
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT count(*)::int AS n FROM public.prescriptions WHERE patient_id=$1',[patientId]))).rows[0].n,1);
  });
  it('links one recorded refill to a confirmed current request and resolves it atomically',async()=>{
    const s={patientId,kind:'portal',sourceId:randomUUID()};
    await db.withoutActor(tx=>tx.query("INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content) VALUES($1,$2,$3,'patient','Refill Request: Fixture medication','Given yesterday')",[s.sourceId,patientId,owner.userId]));
    const prepare=()=>rr.refillReviewAction(owner,'prepare',s) as Promise<{stamp:string;version:number;closed:boolean;recorded:boolean}>;
    const p=await prepare();
    const body={...s,stamp:p.stamp,version:1,prescriptionId:rx,outcome:'Verified refill was given',confirmed:true,mutationId:randomUUID()};
    await assert.rejects(rr.refillReviewAction(owner,'record',body),{status:409});
    await rr.refillReviewAction(owner,'save',{...s,stamp:p.stamp,version:0,mutationId:randomUUID(),confirmed:true,
      form:{medication:'Fixture medication',dose:'as charted',decision:'prepared',pharmacy:'',reason:'Reviewed the original request',dueOn:null}});
    await assert.rejects(rr.refillReviewAction(owner,'record',{...body,prescriptionId:randomUUID()}),{status:409});
    await assert.rejects(rr.refillReviewAction(owner,'record',{...body,stamp:'0'.repeat(64)}),{status:409});
    const results=await Promise.all([rr.refillReviewAction(owner,'record',body),rr.refillReviewAction(owner,'record',body)]);
    assert.deepEqual(results[0],results[1]);
    await assert.rejects(rr.refillReviewAction(owner,'record',{...body,mutationId:randomUUID()}),{status:409});
    const done=await prepare(); assert.ok(done.closed&&done.recorded);
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT refills_remaining FROM public.prescriptions WHERE id=$1',[rx]))).rows[0].refills_remaining,1);
  });
  it('logs a miss only, atomically drafts a reached call and task once, and does not mark the result communicated',async()=>{
    const b={id:result,patientId,sourceHash:hash,patientIdentityHash:identity,version:0,mutationId:randomUUID(),confirmed:true,occurredAt:now,followUpOn:null,disposition:'attempted',outcome:'No answer; patient not reached.'};
    const act=(body:object)=>com.resultCommunication(owner,'callback',body) as Promise<{noteId:string|null;taskId:string|null}>;
    await assert.rejects(act({...b,patientId:other}),{status:404});await assert.rejects(act({...b,sourceHash:'0'.repeat(64)}),{status:409});
    assert.equal((await act(b)).noteId,null);
    const good={...b,mutationId:randomUUID(),version:1,disposition:'reached',outcome:'Confirmed patient and discussed the result.',taskTitle:'Check back with patient',followUpOn:new Date(Date.now()+7*86_400_000).toISOString().slice(0,10)};
    await assert.rejects(act({...good,followUpOn:null}),{status:400});const saved=await act(good);assert.ok(saved.noteId&&saved.taskId);assert.deepEqual(await act(good),saved);
    const queried=await db.withActor(owner,tx=>tx.query('SELECT n.notes,n.status,n.signed_at,t.physician_id,r.state FROM public.patient_notes n,public.tasks t,public.result_followthrough r WHERE n.id=$1 AND t.id=$2 AND r.id=$3',[saved.noteId,saved.taskId,result]));
    assert.match(queried.rows[0].notes,/discussed the result/);assert.equal(queried.rows[0].status,'draft');assert.equal(queried.rows[0].signed_at,null);assert.equal(queried.rows[0].physician_id,owner.userId);assert.equal(queried.rows[0].state,'reviewed');
    const history=await com.resultCommunication(owner,'callback-prepare',{id:result,patientId}) as {history:{details:{noteId:string|null}}[]};
    assert.deepEqual(history.history.map(h=>h.details.noteId),[saved.noteId,null]);
  });
  it('rings only the authorized clinic handset and rechecks before a single non-recording bridge',async()=>{
    const s:Settings={practice,desk:'+14165550111',from:'+14165550112',origin:'https://test.invalid',account:'AC'+'a'.repeat(32),token:'fake-token-for-an-offline-fixture'};
    const b={patientId,id:result,sourceHash:hash},sid='CA'+'b'.repeat(32);
    await assert.rejects(dial.resultDial(peer,'preview',b,s));
    const preview=await dial.resultDial(owner,'preview',b,s) as {contactHash:string};
    let rings=0;const start={...b,attemptId:randomUUID(),contactHash:preview.contactHash,confirmed:true};
    const ring=async()=>{rings++;return sid;};
    await dial.resultDial(owner,'start',start,s,ring);await dial.resultDial(owner,'start',start,s,ring);assert.equal(rings,1);
    await assert.rejects(dial.connectResultCall(start.attemptId,s,'CA'+'c'.repeat(32)));
    await db.withoutActor(tx=>tx.query("UPDATE public.patients SET preferred_contact_method='email' WHERE id=$1",[patientId]));
    await assert.rejects(dial.connectResultCall(start.attemptId,s,sid));
    await db.withoutActor(tx=>tx.query("UPDATE public.patients SET preferred_contact_method='phone' WHERE id=$1",[patientId]));
    assert.match(await dial.connectResultCall(start.attemptId,s,sid),/do-not-record/);await assert.rejects(dial.connectResultCall(start.attemptId,s,sid));
  });
  it('runs OCR only for the confirmed chart and stores no original or chart changes',async()=>{
    const base={patientId,identityHash:identity,confirmed:true,language:'en',base64:Buffer.from('synthetic fixture').toString('base64')};
    let n=0;const ocr=async()=>{n++;return [{page:1,text:'Synthetic discharge wording',method:'ocr' as const}];};
    await assert.rejects(scan.visitScanAction(peer,'extract',base,ocr),{status:404});
    await assert.rejects(scan.visitScanAction(owner,'extract',{...base,patientId:other},ocr),{status:409});
    await assert.rejects(scan.visitScanAction(owner,'extract',{...base,confirmed:false},ocr),{status:400});assert.equal(n,0);
    const r=await scan.visitScanAction(owner,'extract',base,ocr) as {pages:{text:string}[]};assert.equal(r.pages[0]?.text,'Synthetic discharge wording');assert.equal(n,1);
    await assert.rejects(scan.visitScanAction(owner,'extract',base,async()=>{
      await db.withoutActor(tx=>tx.query("UPDATE public.patients SET date_of_birth='1980-01-02' WHERE id=$1",[patientId]));
      return [{page:1,method:'ocr',text:'Must not return this stale result'}];
    }),{status:409});
    const counts=await db.withActor(owner,tx=>tx.query('SELECT count(*)::int AS n FROM public.patient_documents WHERE patient_id=$1',[patientId]));assert.equal(counts.rows[0].n,1);
  });
});
