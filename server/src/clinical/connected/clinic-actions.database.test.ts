import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer,type Server} from 'node:http';

describe('clinic action workflows on restricted PostgreSQL',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),referrals:typeof import('./referral-exceptions.js'),documents:typeof import('./document-actions.js'),forms:typeof import('./form-packs.js'),inbox:typeof import('./inbox.js');
  let storage:Server,etag='"clinic-actions-1"';
  const owner={userId:randomUUID(),email:`${randomUUID()}@test.local`},other={userId:randomUUID(),email:`${randomUUID()}@test.local`};
  const patient=randomUUID(),second=randomUUID(),document=randomUUID(),quote='Arrange follow-up to discuss the specialist report with the patient.';
  before(async()=>{
    storage=createServer((_req,res)=>{res.writeHead(200,{ETag:etag,'Content-Length':100});res.end();});
    await new Promise<void>(resolve=>storage.listen(0,'127.0.0.1',resolve));process.env.S3_ENDPOINT=`http://127.0.0.1:${(storage.address() as {port:number}).port}`;
    process.env.AWS_ACCESS_KEY_ID??='test-access-key';process.env.AWS_SECRET_ACCESS_KEY??='test-secret-key';
    db=await import('../../db.js');referrals=await import('./referral-exceptions.js');documents=await import('./document-actions.js');forms=await import('./form-packs.js');inbox=await import('./inbox.js');
    await db.withoutActor(async tx=>{
      for(const actor of [owner,other])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[actor.userId,actor.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$3,'Synthetic','Action'),($2,$3,'Synthetic','Second')",[patient,second,owner.userId]);
      await tx.query("INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size) VALUES($1,$2,$3,'Synthetic Action','review.pdf',$4,'application/pdf',100)",[document,owner.userId,patient,`${owner.userId}/${document}.pdf`]);
    });
    await db.withActor(owner,async tx=>{await tx.query("SET LOCAL app.document_text_write='on'");await tx.query(`INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at)
      VALUES($1,$2,$3,$4,$5,'en','approved',$6::jsonb,now())`,[document,owner.userId,patient,`${owner.userId}/${document}.pdf`,etag,JSON.stringify([{page:1,method:'embedded',text:quote,reviewedText:quote,included:true,reviewed:true}])]);});
  });
  after(async()=>{
    if(storage)await new Promise<void>(resolve=>storage.close(()=>resolve()));
    await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.tasks WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.clinic_pdf_templates WHERE physician_id=ANY($1)',[[owner.userId,other.userId]]);await tx.query('DELETE FROM public.patients WHERE id=ANY($1)',[[patient,second]]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner.userId,other.userId]]);});
    await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();
  });
  const ref=async()=> (await db.withActor(owner,tx=>tx.query(`INSERT INTO public.referrals(physician_id,patient_id,patient_name,referring_provider,specialist_name,specialty,reason,urgency,status) VALUES($1,$2,'Synthetic Action','Synthetic Doctor','Synthetic Specialist','Other','Synthetic reason','routine','pending') RETURNING id`,[owner.userId,patient]))).rows[0]!.id as string;
  const readRef=async(referralId:string)=>(await referrals.referralExceptionAction(owner,'read',{patientId:patient,referralId})) as {referral:{stamp:string};item:{version:number;state:string;replacement_referral_id:string}|null;events:unknown[]};
  const exception=async(referralId:string)=>({patientId:patient,referralId,version:0,sourceStamp:(await readRef(referralId)).referral.stamp,mutationId:randomUUID(),reason:'missing_information',nextAction:'Obtain the requested report and confirm the recipient.',dueDate:'2020-01-01',confirmed:true});
  it('runs without superuser or RLS bypass',async()=>{const role=(await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);});
  it('records one exception on retry and exposes it in the overdue attention queue',async()=>{
    const referralId=await ref(),body=await exception(referralId);await referrals.referralExceptionAction(owner,'save',body);await referrals.referralExceptionAction(owner,'save',body);
    const read=await readRef(referralId);assert.equal(read.item!.version,1);assert.equal(read.events.length,1);
    const page=await inbox.inboxAction(owner,'list',{kind:'referral',attentionOnly:true,overdueOnly:true}) as {items:Array<{id:string;due_date:string;state:string}>};
    assert.ok(page.items.some(row=>row.id===referralId&&row.state==='needs_attention'&&row.due_date==='2020-01-01'));
    await assert.rejects(referrals.referralExceptionAction(owner,'save',{...body,nextAction:'Different content'}));
    await assert.rejects(referrals.referralExceptionAction(owner,'save',{...body,mutationId:randomUUID()}));
    await assert.rejects(referrals.referralExceptionAction(other,'read',{patientId:patient,referralId}));
    await assert.rejects(referrals.referralExceptionAction(owner,'read',{patientId:second,referralId}));
    await assert.rejects(db.withActor(owner,tx=>tx.query("UPDATE public.referral_exceptions SET next_action='Bypass',version=version+1 WHERE id=$1",[referralId])));
  });
  it('resolves without claiming delivery or report review and can record a subsequent issue',async()=>{
    const referralId=await ref(),body=await exception(referralId);await referrals.referralExceptionAction(owner,'save',body);const saved=await readRef(referralId);
    await referrals.referralExceptionAction(owner,'resolve',{...body,version:1,sourceStamp:saved.referral.stamp,mutationId:randomUUID(),nextAction:'Missing information obtained.'});
    assert.equal((await readRef(referralId)).item!.state,'resolved');
    const row=(await db.withActor(owner,tx=>tx.query('SELECT sent_at,recipient_confirmed_at,acknowledged_at FROM public.referrals WHERE id=$1',[referralId]))).rows[0];assert.deepEqual(row,{sent_at:null,recipient_confirmed_at:null,acknowledged_at:null});
    await referrals.referralExceptionAction(owner,'save',{...body,version:2,sourceStamp:(await readRef(referralId)).referral.stamp,mutationId:randomUUID(),reason:'declined'});
    assert.equal((await readRef(referralId)).item!.state,'open');
  });
  it('redirects using a saved same-patient letter, retaining old history and creating exactly one unsent referral',async()=>{
    const referralId=await ref(),body=await exception(referralId),letter=randomUUID(),wrongLetter=randomUUID();
    await db.withActor(owner,async tx=>{for(const [id,patientId] of [[letter,patient],[wrongLetter,second]])await tx.query(`INSERT INTO public.chart_letters(id,physician_id,patient_id,patient_name,kind,title,text,file_name,recipient,content_hash) VALUES($1,$2,$3,'Synthetic','referral_letter','Replacement referral','Synthetic replacement letter','letter.txt','New specialist','synthetic-hash')`,[id,owner.userId,patientId]);});
    await referrals.referralExceptionAction(owner,'save',body);const stamp=(await readRef(referralId)).referral.stamp;
    const reroute={...body,version:1,sourceStamp:stamp,mutationId:randomUUID(),replacementLetterId:letter};
    await assert.rejects(referrals.referralExceptionAction(owner,'reroute',{...reroute,replacementLetterId:wrongLetter}));
    await referrals.referralExceptionAction(owner,'reroute',reroute);await referrals.referralExceptionAction(owner,'reroute',reroute);
    const result=await readRef(referralId);assert.equal(result.item!.state,'rerouted');assert.equal(result.events.length,2);
    const rows=(await db.withActor(owner,tx=>tx.query('SELECT id,status,sent_at,recipient_confirmed_at,acknowledged_at FROM public.referrals WHERE id=ANY($1)',[[referralId,result.item!.replacement_referral_id]]))).rows;
    assert.equal(rows.find(r=>r.id===referralId).status,'cancelled');const replacement=rows.find(r=>r.id!==referralId);assert.equal(replacement.status,'pending');assert.equal(replacement.sent_at,null);assert.equal(replacement.recipient_confirmed_at,null);
    await assert.rejects(referrals.referralExceptionAction(owner,'save',{...body,version:2,sourceStamp:result.referral.stamp,mutationId:randomUUID()}));
  });
  it('keeps an open exception visible after the source referral is withdrawn and permits an explicit resolution',async()=>{
    const referralId=await ref(),body=await exception(referralId);await referrals.referralExceptionAction(owner,'save',body);
    await db.withActor(owner,tx=>tx.query("UPDATE public.referrals SET status='cancelled' WHERE id=$1",[referralId]));
    const page=await inbox.inboxAction(owner,'list',{kind:'referral',attentionOnly:true}) as {items:Array<{id:string}>};assert.ok(page.items.some(row=>row.id===referralId));
    const current=await readRef(referralId);await referrals.referralExceptionAction(owner,'resolve',{...body,version:1,sourceStamp:current.referral.stamp,mutationId:randomUUID(),nextAction:'Clinician confirmed withdrawal; no further referral action.'});
    assert.equal((await readRef(referralId)).item!.state,'resolved');
  });
  const prepare=async()=>documents.documentActions(owner,'prepare',{patientId:patient,documentId:document}) as Promise<{sourceHash:string;draft:{version:number}|null;history:unknown[]}>;
  const draft=async()=>({id:randomUUID(),patientId:patient,documentId:document,version:0,mutationId:randomUUID(),sourceHash:(await prepare()).sourceHash,
    actions:[{id:randomUUID(),kind:'task',title:'Arrange follow-up',text:'Contact the patient to arrange the documented follow-up.',quote,dueDate:null,decision:'pending'}],patientConfirmed:false,confirmed:false});
  it('saves and resumes unapproved proposals without creating tasks; rejects stale version and wrong-patient access',async()=>{
    const body=await draft();await documents.documentActions(owner,'save',body);await documents.documentActions(owner,'save',body);assert.equal((await prepare()).draft!.version,1);
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT id FROM public.tasks WHERE patient_id=$1',[patient]))).rowCount,0);
    await assert.rejects(documents.documentActions(owner,'save',{...body,mutationId:randomUUID()}));
    await assert.rejects(documents.documentActions(owner,'prepare',{patientId:second,documentId:document}));
    await assert.rejects(documents.documentActions(other,'prepare',{patientId:patient,documentId:document}));
    await documents.documentActions(owner,'dismiss',{...body,version:1,mutationId:randomUUID()});
  });
  it('requires exact evidence, patient confirmation and explicit decisions; atomically creates tasks but never sends messages',async()=>{
    const body=await draft();await assert.rejects(documents.documentActions(owner,'save',{...body,actions:[{...body.actions[0],quote:'This invented passage does not exist.'}]}));
    await assert.rejects(documents.documentActions(owner,'apply',body));
    await assert.rejects(documents.documentActions(owner,'apply',{...body,confirmed:true,patientConfirmed:true}));
    const request={...body,confirmed:true,patientConfirmed:true,actions:[{...body.actions[0],decision:'approve'},
      {...body.actions[0],id:randomUUID(),kind:'message',title:'Follow-up message',text:'Please contact the clinic to arrange follow-up.',decision:'approve'}]};
    await documents.documentActions(owner,'apply',request);await documents.documentActions(owner,'apply',request);
    const tasks=await db.withActor(owner,tx=>tx.query('SELECT title,status,due_date FROM public.tasks WHERE patient_id=$1',[patient]));assert.equal(tasks.rowCount,1);assert.equal(tasks.rows[0].status,'pending');assert.equal(tasks.rows[0].due_date,null);
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT id FROM public.document_action_receipts WHERE review_id=$1',[body.id]))).rowCount,2);
    const duplicate={...request,id:randomUUID(),mutationId:randomUUID(),actions:[{...request.actions[0],id:randomUUID()}]};
    await assert.rejects(documents.documentActions(owner,'apply',duplicate));assert.equal((await db.withActor(owner,tx=>tx.query('SELECT id FROM public.tasks WHERE patient_id=$1',[patient]))).rowCount,1);
    await assert.rejects(db.withActor(owner,async tx=>{await tx.query("SET LOCAL app.connected_workflow_write='on'");await tx.query('UPDATE public.document_action_reviews SET version=version+1 WHERE id=$1',[body.id]);}));
  });
  it('refuses changed original documents and permits explicit stale-draft dismissal',async()=>{
    const body=await draft();await documents.documentActions(owner,'save',body);etag='"changed"';
    await assert.rejects(documents.documentActions(owner,'apply',{...body,version:1,mutationId:randomUUID(),confirmed:true,patientConfirmed:true,actions:body.actions.map(a=>({...a,decision:'approve'}))}));
    await documents.documentActions(owner,'dismiss',{...body,version:1,mutationId:randomUUID()});etag='"clinic-actions-1"';
  });
  it('suspends existing task progress when reviewed document text changes',async()=>{
    const task=(await db.withActor(owner,tx=>tx.query('SELECT id FROM public.tasks WHERE patient_id=$1',[patient]))).rows[0];
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT public.clinic_link_current($1) AS current',[task.id]))).rows[0].current,true);
    await db.withActor(owner,async tx=>{await tx.query("SET LOCAL app.document_text_write='on'");await tx.query('UPDATE public.document_text_reviews SET version=version+1 WHERE document_id=$1',[document]);});
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT public.clinic_link_current($1) AS current',[task.id]))).rows[0].current,false);
    await assert.rejects(db.withActor(owner,tx=>tx.query("UPDATE public.tasks SET status='completed' WHERE id=$1",[task.id])));
  });
  it('imports versioned private worksheet copies once, with judgment fields never eligible for drafting',async()=>{
    const body={key:'work-function',version:1,confirmed:true};
    const first=await forms.formPackAction(owner,'import',body) as {template:{id:string;fields:Array<{name:string;answerKind:string}>}};
    const retry=await forms.formPackAction(owner,'import',body) as typeof first;assert.equal(first.template.id,retry.template.id);
    assert.equal(first.template.fields.find(f=>f.name==='restrictions')!.answerKind,'judgment');
    const separate=await forms.formPackAction(other,'import',body) as typeof first;assert.notEqual(separate.template.id,first.template.id);
    assert.equal((await db.withActor(other,tx=>tx.query('SELECT id FROM public.clinic_pdf_templates WHERE id=$1',[first.template.id]))).rowCount,0);
    await assert.rejects(forms.formPackAction(owner,'import',{...body,confirmed:false}));await assert.rejects(forms.formPackAction(owner,'import',{...body,version:99}));
  });
});
