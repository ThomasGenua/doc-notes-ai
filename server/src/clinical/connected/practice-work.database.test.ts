import { after,before,describe,it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
interface Reply {id:string;version:number;patientIdentityHash:string;items:Array<{id:string;state:string;response?:{reportedBy:string};disposition?:{transmissionStatus:string};version:number}>;live:boolean;emr:{live:boolean};bindingHash:string}
describe('practice work — restricted database',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),work:typeof import('./practice-work.js'),config:typeof import('./practice-config.js');
  const owner={userId:randomUUID(),email:`${randomUUID()}@test.local`},other={userId:randomUUID(),email:`${randomUUID()}@test.local`},patientActor={userId:randomUUID(),email:`${randomUUID()}@test.local`},caregiver={userId:randomUUID(),email:`${randomUUID()}@test.local`},staff={userId:randomUUID(),email:`${randomUUID()}@test.local`},unverified={userId:randomUUID(),email:`${randomUUID()}@test.local`};
  const patient=randomUUID(),second=randomUUID(),practice=randomUUID(),checkin=randomUUID(),recall=randomUUID(),grant=randomUUID(),template=randomUUID(),form=randomUUID(),pharmacy=randomUUID();
  let identity='',content:{instructions:string;questions:Array<{key:string;label:string}>;templateId:string|null;packId:string|null;packVersion:number|null;pharmacy:null};
  const call=(actor:typeof owner,action:string,body:unknown)=>work.practiceWorkAction(actor,action,body) as Promise<Reply>;
  const configuration=(action:string,body:unknown)=>config.practiceConfigAction(owner,action,body) as Promise<Reply>;
  const create=(id:string,kind='checkin',patch={})=>({id,patientId:patient,patientIdentityHash:identity,kind,title:'Synthetic follow-up',dueOn:'2026-11-15',audience:'patient',assigneeId:null,practiceId:null,content,confirmed:true,...patch});
  const change=(id:string,version:number,patch={})=>({id,version,mutationId:randomUUID(),confirmed:true,outcome:'Synthetic reviewed outcome.',decision:'reviewed',duplicateId:null,transmission:null,...patch});
  before(async()=>{
    db=await import('../../db.js');work=await import('./practice-work.js');config=await import('./practice-config.js');
    await db.withoutActor(async tx=>{
      for(const actor of [owner,other,patientActor,caregiver,staff,unverified])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,$3)',[actor.userId,actor.email,actor===unverified?null:new Date()]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$3,'Synthetic','Practice','1980-01-01'),($2,$3,'Synthetic','Second','1981-01-01')",[patient,second,owner.userId]);
      await tx.query('INSERT INTO public.patient_portal_accounts(patient_id,email,is_active) VALUES($1,$2,true)',[patient,patientActor.email]);
      await tx.query("INSERT INTO public.practices(id,name,created_by) VALUES($1,'Synthetic Practice',$2)",[practice,owner.userId]);
      await tx.query("INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'owner',true),($1,$3,'staff',true)",[practice,owner.userId,staff.userId]);
    });
    identity=(await call(owner,'context',{patientId:patient})).patientIdentityHash;
    content={instructions:'Synthetic instructions. Contact the clinic separately for urgent concerns.',questions:[{key:'q1',label:'What changed?'}],templateId:null,packId:null,packVersion:null,pharmacy:null};
  });
  after(async()=>{
    await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.patients WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.practices WHERE id=$1',[practice]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner,other,patientActor,caregiver,staff,unverified].map(a=>a.userId)]);});
    await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();
  });
  it('binds exact identity, owner, patient, audience and idempotency',async()=>{
    await assert.rejects(call(other,'create',create(checkin)),{status:404});
    await assert.rejects(call(owner,'create',create(checkin,'checkin',{patientIdentityHash:'0'.repeat(64)})),{status:409});
    await assert.rejects(call(owner,'create',create(checkin,'pharmacy')),{status:400});
    const saved=await call(owner,'create',create(checkin));assert.deepEqual(await call(owner,'create',create(checkin)),saved);
    await assert.rejects(call(owner,'create',create(checkin,'checkin',{title:'Different retry'})),{status:409});
    assert.equal((await call(other,'list',{})).items.length,0);
    assert.equal((await call(patientActor,'list',{})).items.length,1);
    assert.equal((await call(staff,'list',{})).items.length,0);
    await assert.rejects(call(other,'history',{id:checkin}),{status:404});
  });
  it('preserves attributed responses, retries and review versions',async()=>{
    const response={id:checkin,version:1,mutationId:randomUUID(),confirmed:true,answers:{q1:'Synthetic patient report.'}};
    await assert.rejects(call(patientActor,'respond',{...response,answers:{q1:'Report',extra:'Injected'}}),{status:400});
    const saved=await call(patientActor,'respond',response);assert.deepEqual(await call(patientActor,'respond',response),saved);
    assert.equal((await call(owner,'list',{patientId:patient})).items[0]?.response?.reportedBy,'patient-reported');
    await assert.rejects(call(patientActor,'review',change(checkin,2)),{status:403});
    await assert.rejects(call(owner,'review',change(checkin,1)),{status:409});
    await call(owner,'review',change(checkin,2));
    await assert.rejects(call(patientActor,'respond',{...response,mutationId:randomUUID(),version:3}),{status:409});
    assert.equal((await call(owner,'history',{id:checkin})).items.length,3);
    assert.equal((await call(owner,'timeline',{patientId:patient})).items.length,1);
    assert.equal((await call(owner,'timeline',{patientId:second})).items.length,0);
    await assert.rejects(call(patientActor,'timeline',{patientId:patient}),{status:404});
  });
  it('requires verified caregiver acceptance and restricts scope and revocation',async()=>{
    await call(owner,'create',create(recall,'recall'));
    const invite={id:grant,patientId:patient,patientIdentityHash:identity,email:caregiver.email,relationship:'Synthetic caregiver',authority:'Synthetic explicit patient consent recorded.',scopes:['checkin'],expiresAt:new Date(Date.now()+86400000).toISOString(),confirmed:true};
    await work.careDelegateAction(owner,'create',invite);await work.careDelegateAction(owner,'create',invite);
    assert.equal((await call(caregiver,'list',{})).items.length,0);
    await assert.rejects(work.careDelegateAction(other,'accept',{id:grant,confirmed:true}),{status:404});
    await work.careDelegateAction(caregiver,'accept',{id:grant,confirmed:true});
    assert.deepEqual((await call(caregiver,'list',{})).items.map(r=>r.id),[checkin]);
    await assert.rejects(call(caregiver,'history',{id:recall}),{status:404});
    await work.careDelegateAction(owner,'revoke',{id:grant,confirmed:true});
    assert.equal((await call(caregiver,'list',{})).items.length,0);
    await assert.rejects(call(caregiver,'history',{id:checkin}),{status:404});
    const unverifiedGrant=randomUUID();await work.careDelegateAction(owner,'create',{...invite,id:unverifiedGrant,email:unverified.email});
    await assert.rejects(work.careDelegateAction(unverified,'accept',{id:unverifiedGrant,confirmed:true}),{status:404});
  });
  it('does not confuse caregiver-reported answers with patient report or extend chart access',async()=>{
    const id=randomUUID();await work.careDelegateAction(owner,'create',{id,patientId:patient,patientIdentityHash:identity,email:caregiver.email,relationship:'Synthetic guardian',authority:'Reviewed synthetic authority.',scopes:['recall'],expiresAt:new Date(Date.now()+86400000).toISOString(),confirmed:true});
    await work.careDelegateAction(caregiver,'accept',{id,confirmed:true});
    await call(caregiver,'respond',{id:recall,version:1,mutationId:randomUUID(),confirmed:true,answers:{q1:'Synthetic caregiver report.'}});
    assert.equal((await call(owner,'list',{patientId:patient})).items.find(r=>r.id===recall)?.response?.reportedBy,'caregiver-reported');
    // The outcome is the clinician's own note, and may be about the caregiver.
    await call(owner,'review',change(recall,2,{outcome:'Synthetic private remark about the caregiver.'}));
    for(const seen of [await call(caregiver,'list',{}),await call(caregiver,'history',{id:recall}),await call(patientActor,'list',{}),await call(patientActor,'history',{id:recall})]){
      assert.ok(seen.items.length>0);assert.doesNotMatch(JSON.stringify(seen),/private remark/);
    }
    for(const seen of [await call(owner,'list',{patientId:patient}),await call(owner,'history',{id:recall})])assert.match(JSON.stringify(seen),/private remark/);
    assert.equal((await db.withActor(caregiver,tx=>tx.query('SELECT id FROM public.patients WHERE id=$1',[patient]))).rowCount,0);
    await db.withoutActor(tx=>tx.query("UPDATE public.users SET email_confirmed_at=NULL WHERE id=$1",[caregiver.userId]));
    assert.equal((await call(caregiver,'list',{})).items.length,0);
  });
  it('keeps staff prep factual, scoped to membership and separate from PDF approval',async()=>{
    const pdf=await PDFDocument.create(),page=pdf.addPage([612,792]);
    pdf.getForm().createTextField('name').addToPage(page,{x:50,y:700,width:400,height:40});
    pdf.getForm().createTextField('judgment').addToPage(page,{x:50,y:600,width:400,height:40});
    const {pdfAction}=await import('./pdf-service.js');
    await pdfAction(owner,'save',{id:template,name:'Synthetic preparation form',original:Buffer.from(await pdf.save()).toString('base64'),fields:[{name:'name',label:'Reported name',type:'text',answerKind:'factual',required:false},{name:'judgment',label:'Clinical judgment',type:'text',answerKind:'judgment',required:false}],blankConfirmed:true});
    const assignment=create(form,'form',{audience:'staff',assigneeId:staff.userId,practiceId:practice,content:{...content,templateId:template,questions:[{key:'name',label:'Reported name'}]}});
    await assert.rejects(call(owner,'create',{...assignment,content:{...assignment.content,questions:[{key:'judgment',label:'Clinical judgment'}]}}),{status:409});
    await call(owner,'create',assignment);
    await call(staff,'respond',{id:form,version:1,mutationId:randomUUID(),confirmed:true,answers:{name:'Synthetic Name'}});
    await assert.rejects(call(staff,'import-form',change(form,2)),{status:403});
    await call(owner,'review',change(form,2));
    const imported=change(form,3);await call(owner,'import-form',imported);await call(owner,'import-form',imported);
    const draft=(await db.withActor(owner,tx=>tx.query('SELECT reviewed,answers FROM public.clinic_pdf_drafts WHERE id=$1',[imported.mutationId]))).rows[0];
    assert.deepEqual(draft.reviewed,[]);assert.deepEqual(draft.answers,{name:'Synthetic Name'});
    await db.withoutActor(tx=>tx.query('UPDATE public.practice_members SET is_active=false WHERE practice_id=$1 AND user_id=$2',[practice,staff.userId]));
    await assert.rejects(call(staff,'history',{id:form}),{status:404});
    assert.equal((await db.withActor(staff,tx=>tx.query('SELECT id FROM public.practice_work_items WHERE id=$1',[form]))).rowCount,0);
  });
  it('qualifies exact blank/mapping/sample bindings without claiming clinical approval',async()=>{
    const preview=await configuration('pdf-preview',{templateId:template,sampleAnswers:{name:'Synthetic Name',judgment:'Synthetic only'},syntheticOnly:true});
    const body={id:randomUUID(),kind:'pdf',name:'Synthetic qualification',version:0,mutationId:randomUUID(),confirmed:true,content:{templateId:template,sourceUrl:'https://example.org/blank',revision:'Synthetic v1',sampleAnswers:{name:'Synthetic Name',judgment:'Synthetic only'},bindingHash:preview.bindingHash,visualChecked:true,blankAndPermissionChecked:true,syntheticOnly:true}};
    await assert.rejects(configuration('save',{...body,content:{...body.content,bindingHash:'0'.repeat(64)}}),{status:409});
    const result=await configuration('save',body);assert.equal(result.live,false);assert.equal((await configuration('save',body)).version,1);
    await assert.rejects(configuration('save',{...body,mutationId:randomUUID()}),{status:409});
  });
  it('records pharmacy decisions, same-patient duplicates and evidence without live send claims',async()=>{
    const request=create(pharmacy,'pharmacy',{audience:'owner',content:{...content,questions:[],pharmacy:{requestType:'renewal',medication:'Synthetic medication',pharmacy:'Synthetic pharmacy',receivedOn:'2026-01-01',reference:'SYNTH-1'}}});
    await call(owner,'create',request);
    const evidence={destination:'Synthetic destination',reference:'Synthetic manual log',occurredAt:'2026-01-01T12:00:00Z'};
    await assert.rejects(call(owner,'manual-transmission',change(pharmacy,1,{transmission:evidence})),{status:409});
    await assert.rejects(call(owner,'review',change(pharmacy,1,{decision:'duplicate',duplicateId:recall})),{status:404});
    await call(owner,'review',change(pharmacy,1,{decision:'prepared'}));
    await call(owner,'manual-transmission',change(pharmacy,2,{transmission:evidence}));
    assert.equal((await call(owner,'list',{patientId:patient})).items.find(r=>r.id===pharmacy)?.disposition?.transmissionStatus,'manually-recorded-unverified');
    assert.equal((await call(patientActor,'list',{})).items.some(r=>r.id===pharmacy),false);
    const duplicate=randomUUID();await call(owner,'create',{...request,id:duplicate});
    await call(owner,'review',change(duplicate,1,{decision:'duplicate',duplicateId:pharmacy}));await call(owner,'close',change(duplicate,2));
  });
  it('requires current clinician validation for specialty packs and keeps EMR disabled',async()=>{
    const pack=randomUUID(),body={id:pack,kind:'specialty',name:'Synthetic specialty',version:0,mutationId:randomUUID(),confirmed:true,content:{status:'draft',specialty:'Synthetic specialty',instructions:content.instructions,questions:content.questions,sourceUrl:'https://example.org/source',revision:'Synthetic v1',reviewBy:'2099-01-01',clinicianAttested:false}};
    await configuration('save',body);
    const assignment=create(randomUUID(),'checkin',{content:{...content,packId:pack,packVersion:1}});
    await assert.rejects(call(owner,'create',assignment),{status:409});
    await assert.rejects(configuration('save',{...body,version:1,mutationId:randomUUID(),content:{...body.content,status:'validated'}}),{status:400});
    await configuration('save',{...body,version:1,mutationId:randomUUID(),content:{...body.content,status:'validated',clinicianAttested:true}});
    await call(owner,'create',{...assignment,content:{...assignment.content,packVersion:2}});
    await assert.rejects(call(owner,'create',{...assignment,id:randomUUID(),content:{...assignment.content,packVersion:2,instructions:'Changed'}}),{status:409});
    await configuration('save',{id:randomUUID(),kind:'emr',name:'Synthetic readiness',version:0,mutationId:randomUUID(),confirmed:true,content:{vendor:'unknown',province:'Ontario',documentationUrl:'',sandboxReference:'',privacyApprovalReference:'',patientMatchingReference:'',receiptTestingReference:''}});
    assert.equal((await configuration('list',{})).emr.live,false);
  });
  it('denies direct writes and includes new records in owner patient export',async()=>{
    await assert.rejects(db.withActor(owner,tx=>tx.query("UPDATE public.practice_work_items SET state='closed' WHERE id=$1",[recall])));
    const {collectPatientExport}=await import('../patient-export-data.js');
    const exported=await db.withActor(owner,tx=>collectPatientExport(tx,owner.userId,patient)) as unknown as Record<string,unknown[]>;
    assert.ok(exported.practice_work_items!.length>=5);assert.ok(exported.practice_work_events!.length>=8);assert.ok(exported.care_delegate_grants!.length>=3);
    await db.withoutActor(tx=>tx.query('UPDATE public.patient_portal_accounts SET is_active=false WHERE patient_id=$1',[patient]));
    assert.equal((await call(patientActor,'list',{})).items.length,0);
    await assert.rejects(call(patientActor,'history',{id:recall}),{status:404});
  });
});
