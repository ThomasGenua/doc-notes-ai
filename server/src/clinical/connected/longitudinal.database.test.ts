import {before,after,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {CareSource} from './care-cases.js';
import type {medicationSnapshot} from './medication-checkin.js';
describe('medication and longitudinal reviews — restricted database',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),work:typeof import('./practice-work.js'),care:typeof import('./care-cases.js'),med:typeof import('./medication-checkin.js');
  const owner={userId:randomUUID(),email:`${randomUUID()}@test.local`},portal={userId:randomUUID(),email:`${randomUUID()}@test.local`},stranger={userId:randomUUID(),email:`${randomUUID()}@test.local`};
  const patient=randomUUID(),other=randomUUID(),note=randomUUID(),assignment=randomUUID(),caseId=randomUUID(),responseId=randomUUID();
  let identity:string,snapshot:Awaited<ReturnType<typeof medicationSnapshot>>,sources:CareSource[],workVersion=1;
  const quote='Synthetic treatment change recorded on this visit.',reported='Synthetic actual use differs.';
  const call=(action:string,raw:unknown,actor=owner)=>work.practiceWorkAction(actor,action,raw);
  const create=()=>({id:assignment,patientId:patient,patientIdentityHash:identity,kind:'checkin',title:'Synthetic medication use',dueOn:'2030-01-01',audience:'patient',assigneeId:null,practiceId:null,confirmed:true,content:{instructions:'Synthetic check-in; no treatment changes.',questions:med.medicationQuestions(snapshot.items),medicationUse:snapshot}});
  const change=(action:string,extra={})=>call(action,{id:assignment,version:workVersion,mutationId:randomUUID(),confirmed:true,outcome:'Synthetic clinician assessment.',...extra});
  before(async()=>{
    db=await import('../../db.js');work=await import('./practice-work.js');care=await import('./care-cases.js');med=await import('./medication-checkin.js');
    await db.withoutActor(async tx=>{for(const actor of [owner,portal,stranger])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[actor.userId,actor.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth,current_medications) VALUES($1,$3,'Synthetic','Medication','1980-01-01',ARRAY['Synthetic recorded medicine']),($2,$3,'Synthetic','Other','1981-01-01',ARRAY[]::text[])",[patient,other,owner.userId]);
      await tx.query('INSERT INTO public.patient_portal_accounts(patient_id,email,is_active) VALUES($1,$2,true)',[patient,portal.email]);
      await tx.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic Medication',$4,'approved',now(),$2)",[note,owner.userId,patient,quote]);
    });
    const context=await call('medication-context',{patientId:patient}) as typeof snapshot&{patientIdentityHash:string};identity=context.patientIdentityHash;snapshot={sourceHash:context.sourceHash,items:context.items};
  });
  after(async()=>{await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.patients WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner,portal,stranger].map(a=>a.userId)]);});await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();});
  it('enforces chart ownership and refuses stale, altered or duplicate medication snapshots',async()=>{
    const role=(await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
    await assert.rejects(call('medication-context',{patientId:patient},portal),{status:404});await assert.rejects(call('medication-context',{patientId:patient},stranger),{status:404});
    const original=create();await assert.rejects(call('create',{...original,content:{...original.content,medicationUse:{...snapshot,sourceHash:'0'.repeat(64)}}}),{status:409});
    await assert.rejects(call('create',{...original,content:{...original.content,questions:[{key:'fake',label:'Fake question'}]}}),{status:400});
    const saved=await call('create',original);assert.deepEqual(await call('create',original),saved);
    await assert.rejects(care.careCaseAction(owner,'source',{patientId:patient,id:assignment,kind:'checkin'}),{status:404});
  });
  it('attributes reported use, requires current comparison and never changes the chart',async()=>{
    const answers=Object.fromEntries(med.medicationQuestions(snapshot.items).map(q=>[q.key,q.key.endsWith(':status')?'not-taking':reported]));answers['medication:additional']='None reported in synthetic test.';
    // Give the exact passage a single occurrence for later grounding checks.
    const response={id:assignment,version:1,mutationId:randomUUID(),confirmed:true,answers};
    await assert.rejects(call('respond',{...response,answers:{...answers,[`${snapshot.items[0]!.key}:status`]:'unverified-status'}},portal),{status:400});
    await call('respond',response,portal);workVersion=2;
    await assert.rejects(change('review'),{status:409});
    await db.withoutActor(tx=>tx.query('UPDATE public.patients SET current_medications=ARRAY[$2] WHERE id=$1',[patient,'Synthetic updated chart entry']));
    await assert.rejects(change('review',{medicationHash:snapshot.sourceHash}),{status:409});
    const current=await call('medication-context',{patientId:patient}) as typeof snapshot;
    await change('review',{medicationHash:current.sourceHash});workVersion=3;
    const stored=(await db.withoutActor(tx=>tx.query('SELECT response FROM public.practice_work_items WHERE id=$1',[assignment]))).rows[0];assert.equal(stored.response.reportedBy,'patient-reported');
    const patientRow=(await db.withoutActor(tx=>tx.query('SELECT current_medications FROM public.patients WHERE id=$1',[patient]))).rows[0];assert.deepEqual(patientRow.current_medications,['Synthetic updated chart entry']);
    sources=await Promise.all([{id:note,kind:'note'},{id:assignment,kind:'checkin'}].map(async ref=>(await care.careCaseAction(owner,'source',{patientId:patient,...ref}) as {source:CareSource}).source));
    assert.match(sources[1]!.content,/patient-reported/);
    await assert.rejects(care.careCaseAction(owner,'source',{patientId:other,id:assignment,kind:'checkin'}),{status:404});
    const context=await care.careCaseAction(owner,'context',{patientId:patient,includeCheckins:true}) as {items:Array<{kind:string}>};assert.ok(context.items.some(s=>s.kind==='checkin'));
    const ordinary=await care.careCaseAction(owner,'context',{patientId:patient}) as {items:Array<{kind:string}>};assert.equal(ordinary.items.some(s=>s.kind==='checkin'),false);
  });
  const basePayload=()=>({sources:sources.map(({id,kind,hash})=>({id,kind,hash})),notes:'Synthetic clinician review.',details:{date:null,medication:'',dose:'',pharmacy:'',destination:'',requirementSource:'',verifiedOn:null,decision:'pending',decisionReason:''},items:[]});
  it('saves source-linked discrepancies and treatment observations without clinical writes',async()=>{
    const d={id:randomUUID(),topic:'Synthetic reported difference',left:{sourceId:note,quote,context:'current-record',eventOn:null},right:{sourceId:assignment,quote:reported,context:'reported',eventOn:null},status:'pending',resolution:'',followupItemId:null};
    const body={id:caseId,patientId:patient,kind:'discrepancy',title:'Synthetic discrepancy',state:'open',dueOn:'2030-01-01',version:0,payload:{...basePayload(),discrepancies:[d]},patientIdentityHash:identity,confirmed:true,mutationId:randomUUID()};
    await assert.rejects(care.careCaseAction(stranger,'save',body),{status:404});await assert.rejects(care.careCaseAction(owner,'save',{...body,dueOn:null}),{status:400});
    await care.careCaseAction(owner,'save',body);assert.deepEqual(await care.careCaseAction(owner,'save',body),{id:caseId,version:1});
    await assert.rejects(care.careCaseAction(owner,'save',{...body,version:1,mutationId:randomUUID(),state:'closed'}),{status:400});
    await assert.rejects(care.careCaseAction(owner,'save',{...body,version:1,mutationId:randomUUID(),payload:{...body.payload,discrepancies:[]}}),{status:409});
    const treatmentResponse={change:'Synthetic recorded change',startedOn:'2026-10-01',sourceId:note,quote,question:'What changed afterwards?',observations:[{id:randomUUID(),on:'2026-10-02',sourceId:assignment,quote:reported,kind:'adherence',reporter:'patient',label:'Actual use report',value:'',unit:'',interpretation:'Attributed report; no causal conclusion.'}],conclusion:'',missingFollowup:''};
    await care.careCaseAction(owner,'save',{...body,id:responseId,kind:'response',title:'Synthetic response',mutationId:randomUUID(),payload:{...basePayload(),treatmentResponse}});
    const read=await care.careCaseAction(owner,'read',{id:responseId,patientId:patient}) as {item:{payload:{treatmentResponse:typeof treatmentResponse}}};assert.equal(read.item.payload.treatmentResponse.observations[0]!.reporter,'patient');
  });
  it('withholds copied case and history when a reviewed report is cancelled',async()=>{
    await change('cancel');workVersion++;
    const read=await care.careCaseAction(owner,'read',{id:caseId,patientId:patient}) as {unavailable:boolean;item:{payload:unknown};history:unknown[]};assert.equal(read.unavailable,true);assert.equal(read.item.payload,null);assert.deepEqual(read.history,[]);
    await assert.rejects(care.careCaseAction(owner,'source',{patientId:patient,id:assignment,kind:'checkin'}),{status:404});
    const withdrawn=(await db.withoutActor(tx=>tx.query('SELECT public.care_case_withdrawn($1) AS withdrawn',[responseId]))).rows[0];assert.equal(withdrawn.withdrawn,true);
  });
});
