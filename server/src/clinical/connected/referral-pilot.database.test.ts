import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createServer,type Server} from 'node:http';
import {PDFDocument} from 'pdf-lib';
type Reply={id:string;version:number;state:string;zipBase64:string;sha256:string;patientIdentityHash:string;items:Array<{id:string;kind:string;openings:Array<{reporter:string}>;disposition:{followupTaskId:string}}>;
  content:{manifest:Array<{sha256:string}>};rows:Array<{observations:number;completed:number;mean_minutes:number;abandoned:number}>;stopped:boolean};
describe('referral packages, follow-up and pilot — restricted database',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),work:typeof import('./practice-work.js'),packages:typeof import('./referral-packages.js'),pilot:typeof import('./clinic-pilot.js'),storage:Server;
  const owner={userId:randomUUID(),email:`${randomUUID()}@test.local`},other={userId:randomUUID(),email:`${randomUUID()}@test.local`},portal={userId:randomUUID(),email:`${randomUUID()}@test.local`};
  const patient=randomUUID(),second=randomUUID(),referral=randomUUID(),checkin=randomUUID(),document=randomUUID(),packet=randomUUID(),pilotId=randomUUID();let identity='',today='',bytes:Buffer,etag='';
  const key=`${owner.userId}/${document}.pdf`;
  const call=(actor:typeof owner,action:string,body:unknown)=>work.practiceWorkAction(actor,action,body) as Promise<Reply>;
  const pkg=(actor:typeof owner,action:string,body:unknown)=>packages.referralPackageAction(actor,action,body) as Promise<Reply>;
  const change=(id:string,version:number,extra={})=>({id,version,mutationId:randomUUID(),confirmed:true,outcome:'Synthetic explicit clinician review.',...extra});
  const prep=()=>({id:packet,patientId:patient,workId:referral,workVersion:3,patientIdentityHash:identity,title:'Synthetic referral package',recipient:'Synthetic recipient',destination:'Synthetic destination',text:'Synthetic clinician-authored referral. Attached records selected explicitly.',sources:[{id:document,kind:'document'}],requirements:[{requirement:'Current recipient requirements',resolution:'Synthetic requirement confirmed.'}],confirmed:true});
  before(async()=>{
    const pdf=await PDFDocument.create();pdf.addPage([612,792]).drawText('Synthetic original - preserve exact bytes',{x:50,y:700});bytes=Buffer.from(await pdf.save());etag=`"${createHash('sha256').update(bytes).digest('hex')}"`;
    storage=createServer((req,res)=>{if(!new URL(req.url??'','http://localhost').pathname.endsWith(key)){res.writeHead(404);res.end();return;}if(req.headers['if-match']&&req.headers['if-match']!==etag){res.writeHead(412);res.end();return;}res.writeHead(200,{ETag:etag,'Content-Length':bytes.length,'Content-Type':'application/pdf'});res.end(req.method==='HEAD'?undefined:bytes);});
    await new Promise<void>(resolve=>storage.listen(0,'127.0.0.1',resolve));process.env.S3_ENDPOINT=`http://127.0.0.1:${(storage.address() as {port:number}).port}`;process.env.AWS_ACCESS_KEY_ID='synthetic';process.env.AWS_SECRET_ACCESS_KEY='synthetic';
    db=await import('../../db.js');work=await import('./practice-work.js');packages=await import('./referral-packages.js');pilot=await import('./clinic-pilot.js');
    await db.withoutActor(async tx=>{
      for(const actor of [owner,other,portal])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[actor.userId,actor.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$3,'Synthetic','Package','1980-01-01'),($2,$3,'Synthetic','Other','1981-01-01')",[patient,second,owner.userId]);
      await tx.query('INSERT INTO public.patient_portal_accounts(patient_id,email,is_active) VALUES($1,$2,true)',[patient,portal.email]);
      await tx.query("INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size) VALUES($1,$2,$3,'Synthetic Package','synthetic.pdf',$4,'application/pdf',$5)",[document,owner.userId,patient,key,bytes.length]);
      await tx.query("SET LOCAL app.document_text_write='on'");await tx.query("INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at) VALUES($1,$2,$3,$4,$5,'en','approved',$6::jsonb,now())",[document,owner.userId,patient,key,etag,JSON.stringify([{page:1,method:'embedded',text:'Synthetic original',reviewedText:'Synthetic original',included:true,reviewed:true}])]);
    });
    identity=(await call(owner,'context',{patientId:patient})).patientIdentityHash;today=(await db.withActor(owner,tx=>tx.query('SELECT public.clinic_today()::text AS day'))).rows[0].day;
    for(const [id,kind,audience] of [[referral,'referral','owner'],[checkin,'checkin','patient']])await call(owner,'create',{id,patientId:patient,patientIdentityHash:identity,kind,audience,title:'Synthetic work',dueOn:'2020-01-01',assigneeId:null,practiceId:null,content:{instructions:'Synthetic instructions',questions:[{key:'q1',label:'Synthetic question?'}]},confirmed:true});
    await call(owner,'respond',{id:referral,version:1,mutationId:randomUUID(),confirmed:true,answers:{q1:'Synthetic preparation'}});await call(owner,'review',change(referral,2));
  });
  after(async()=>{if(storage)await new Promise<void>(resolve=>storage.close(()=>resolve()));await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.patients WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner.userId,other.userId,portal.userId]]);});await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();});
  it('runs with RLS and denies wrong owner, patient and stale preparation',async()=>{
    const role=(await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
    await assert.rejects(pkg(other,'prepare',prep()),{status:404});await assert.rejects(pkg(owner,'prepare',{...prep(),patientId:second}),{status:409});
    await assert.rejects(pkg(owner,'prepare',{...prep(),workVersion:2}),{status:409});
    await assert.rejects(pkg(owner,'prepare',{...prep(),sources:[{id:randomUUID(),kind:'document'}]}));
    await assert.rejects(pkg(owner,'prepare',{...prep(),requirements:[{requirement:'Missing',resolution:''}]}),{status:400});
  });
  it('freezes selected originals, denies unapproved export and binds retries',async()=>{
    const saved=await pkg(owner,'prepare',prep());assert.deepEqual(await pkg(owner,'prepare',prep()),saved);
    await assert.rejects(pkg(owner,'prepare',{...prep(),text:'Different'}),{status:409});
    const row=await pkg(owner,'read',{id:packet,patientId:patient});assert.equal(row.content.manifest[0]!.sha256,createHash('sha256').update(bytes).digest('hex'));
    await assert.rejects(pkg(portal,'read',{id:packet,patientId:patient}),{status:404});
    await assert.rejects(pkg(owner,'download',{id:packet,patientId:patient,version:1,mutationId:randomUUID(),confirmed:true}),{status:409});
    const approval={id:packet,patientId:patient,version:1,mutationId:randomUUID(),confirmed:true};await pkg(owner,'approve',approval);await pkg(owner,'approve',approval);
    const downloaded=await pkg(owner,'download',{id:packet,patientId:patient,version:2,mutationId:randomUUID(),confirmed:true});const zip=Buffer.from(downloaded.zipBase64,'base64');
    assert.equal(zip.readUInt32LE(0),0x04034b50);assert.ok(zip.includes(bytes));assert.equal(createHash('sha256').update(zip).digest('hex'),downloaded.sha256);
  });
  it('validates manual evidence and refuses changed originals before re-export',async()=>{
    const action={id:packet,patientId:patient,version:2,mutationId:randomUUID(),confirmed:true};
    await assert.rejects(pkg(owner,'manual-transmission',{...action,evidence:{destination:'Different',reference:'Synthetic log',occurredAt:new Date().toISOString()}}),{status:400});
    await assert.rejects(pkg(owner,'manual-transmission',{...action,evidence:{destination:'Synthetic destination',reference:'Synthetic log',occurredAt:'2099-01-01T00:00:00Z'}}),{status:400});
    await pkg(owner,'manual-transmission',{...action,evidence:{destination:'Synthetic destination',reference:'Synthetic log',occurredAt:new Date().toISOString()}});
    const old=etag;etag='"changed"';await assert.rejects(pkg(owner,'download',{...action,mutationId:randomUUID()}),{status:409});etag=old;
    await pkg(owner,'withdraw',{...action,mutationId:randomUUID()});await assert.rejects(pkg(owner,'download',{...action,version:3,mutationId:randomUUID()}),{status:409});
  });
  it('distinguishes explicit recipient opening from listing and clinician entry',async()=>{
    assert.equal((await call(owner,'list',{})).items.find(i=>i.id===checkin)?.openings,null);
    await assert.rejects(call(owner,'opened',{id:checkin,confirmed:true}),{status:400});await assert.rejects(call(other,'opened',{id:checkin,confirmed:true}),{status:404});
    await call(portal,'opened',{id:checkin,confirmed:true});await call(portal,'opened',{id:checkin,confirmed:true});
    assert.deepEqual((await call(owner,'list',{})).items.find(i=>i.id===checkin)?.openings.map(o=>o.reporter),['patient']);
    await db.withoutActor(tx=>tx.query('UPDATE public.patient_portal_accounts SET is_active=false WHERE patient_id=$1',[patient]));await assert.rejects(call(portal,'opened',{id:checkin,confirmed:true}),{status:404});
  });
  it('integrates overdue work into the daily queue and creates one optional handoff task',async()=>{
    assert.ok((await call(owner,'list',{filter:'unanswered'})).items.some(i=>i.id===checkin));assert.ok((await call(owner,'list',{filter:'overdue'})).items.some(i=>i.id===checkin));
    const action=change(checkin,1,{followUpOn:today});await call(owner,'followup-task',action);await call(owner,'followup-task',action);
    await assert.rejects(call(owner,'followup-task',change(checkin,2,{followUpOn:today})),{status:409});
    const {inboxAction}=await import('./inbox.js');const inbox=await inboxAction(owner,'list',{daily:true,kind:'practice'}) as {items:Array<{id:string}>};assert.ok(inbox.items.some(i=>i.id===checkin));
    const task=(await db.withActor(owner,tx=>tx.query('SELECT status FROM public.tasks WHERE id=$1',[action.mutationId]))).rows[0];assert.equal(task.status,'pending');
    const upcoming=randomUUID();
    await call(owner,'create',{id:upcoming,patientId:patient,patientIdentityHash:identity,kind:'checkin',audience:'patient',title:'Synthetic contact deadline',dueOn:'2099-01-01',assigneeId:null,practiceId:null,content:{instructions:'Synthetic instructions',questions:[{key:'q1',label:'Synthetic question?'}]},confirmed:true});
    await call(owner,'contact',change(upcoming,1,{followUpOn:'2020-01-01',channel:'phone'}));
    const overdue=await work.practiceWorkAction(owner,'list',{filter:'overdue'}) as {items:Array<{id:string;overdue:boolean}>};
    assert.equal(overdue.items.find(i=>i.id===upcoming)?.overdue,true);
  });
  it('records unpaired pilot counts without patient content and halts after safety signals',async()=>{
    const setup={id:pilotId,name:'Synthetic rehearsal',startsOn:today,endsOn:today,syntheticOnly:true,participants:3,privacyReference:'Synthetic only',clinicApprovalReference:'Synthetic only',consentReference:'Synthetic only',clinicalValidationReference:'Synthetic only',targetMinutesSaved:5,maxCorrectionRate:10,confirmed:true};
    await pilot.clinicPilotAction(owner,'setup',setup);await pilot.clinicPilotAction(owner,'setup',setup);await assert.rejects(pilot.clinicPilotAction(owner,'setup',{...setup,name:'Different'}),{status:409});
    await assert.rejects(pilot.clinicPilotAction(other,'report',{pilotId}),{status:404});
    const body={id:randomUUID(),pilotId,phase:'baseline',workflow:'referral',observedOn:today,minutes:12,corrections:1,abandoned:false,rework:false,safetyStop:false,confirmed:true};
    await assert.rejects(pilot.clinicPilotAction(owner,'record',{...body,patientId:patient}),{status:400});await assert.rejects(pilot.clinicPilotAction(owner,'record',{...body,observedOn:'2099-01-01'}),{status:400});
    await pilot.clinicPilotAction(owner,'record',body);await pilot.clinicPilotAction(owner,'record',body);
    await pilot.clinicPilotAction(owner,'record',{...body,id:randomUUID(),abandoned:true,minutes:120});
    const report=await pilot.clinicPilotAction(owner,'report',{pilotId}) as Reply;assert.equal(report.rows[0]!.observations,2);assert.equal(report.rows[0]!.completed,1);assert.equal(report.rows[0]!.mean_minutes,12);
    await pilot.clinicPilotAction(owner,'record',{...body,id:randomUUID(),safetyStop:true});assert.equal((await pilot.clinicPilotAction(owner,'report',{pilotId}) as Reply).stopped,true);
    await assert.rejects(pilot.clinicPilotAction(owner,'record',{...body,id:randomUUID()}),{status:409});
  });
  it('denies generic writes and includes nonbinary workflow history in patient export',async()=>{
    await assert.rejects(db.withActor(owner,tx=>tx.query("UPDATE public.referral_packages SET state='approved' WHERE id=$1",[packet])));
    const {collectPatientExport}=await import('../patient-export-data.js');const data=await db.withActor(owner,tx=>collectPatientExport(tx,owner.userId,patient)) as Record<string,unknown>;
    assert.equal((data.referral_packages as unknown[]).length,1);assert.ok(!JSON.stringify(data.referral_packages).includes('letter_pdf'));assert.equal((data.practice_work_openings as unknown[]).length,1);
  });
});
