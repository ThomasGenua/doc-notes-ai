import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

describe('patient-scoped worksheet and signed-note shortcuts',{skip:!process.env.DATABASE_ADMIN_URL},()=>{
  const owner={userId:randomUUID(),email:randomUUID()+'@test.invalid'},peer={userId:randomUUID(),email:randomUUID()+'@test.invalid'};
  const patientId=randomUUID(),other=randomUUID(),noteId=randomUUID(),unsigned=randomUUID(),rx=randomUUID(),din='01234567';
  let db:typeof import('../../db.js'),coverage:typeof import('./coverage-paperwork.js').coveragePaperworkAction,result:typeof import('./expected-results.js').expectedResultAction;
  before(async()=>{db=await import('../../db.js');coverage=(await import('./coverage-paperwork.js')).coveragePaperworkAction;result=(await import('./expected-results.js')).expectedResultAction;
    await db.withoutActor(async tx=>{for(const a of [owner,peer])await tx.query('INSERT INTO public.users(id,email) VALUES($1,$2)',[a.userId,a.email]);
      for(const id of [patientId,other])await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Follow-up')",[id,owner.userId]);
      await tx.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic','Reviewed plan','approved',now(),$2)",[noteId,owner.userId,patientId]);
      await tx.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes) VALUES($1,$2,$3,'Synthetic','Considering a test')",[unsigned,owner.userId,patientId]);
      await tx.query("INSERT INTO public.prescriptions(id,physician_id,patient_id,patient_name,medication_name,dosage,frequency) VALUES($1,$2,$3,'Synthetic','Synthetic prior therapy','5 mg','daily')",[rx,owner.userId,patientId]);
    });});
  after(async()=>{try{if(db)await db.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");
    await tx.query('DELETE FROM public.patient_notes WHERE id=ANY($1::uuid[])',[[noteId,unsigned]]);
    await tx.query('DELETE FROM public.patients WHERE id=ANY($1::uuid[])',[[patientId,other]]);await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])',[[owner.userId,peer.userId]]);});}
    finally{await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();}});
  it('saves exact manual wording, detects changed sources and refuses stale, cross-chart and restricted reads',async()=>{
    const scope={patientId,din},fields={product:'Synthetic 10 mg',indication:'Clinician text',criterion:'Criterion',reasonCode:'',history:'Edited response paragraph.',rationale:'Manual rationale.'};
    const {items}=await coverage(owner,'sources',{patientId,page:0}) as {items:{id:string;hash:string}[]};
    const snapshot={effective:'2026-10-30',productKey:'Synthetic exact product presentation',fields,sources:items.map(({id,hash})=>({id,hash})),preview:'Manually refined exact worksheet.',previousPreview:null};
    const write={...scope,version:0,mutationId:randomUUID(),draft:snapshot,confirmed:true};
    assert.deepEqual(await coverage(owner,'draft-status',scope),{version:0});
    assert.deepEqual(await coverage(owner,'draft-save',write),{version:1});assert.deepEqual(await coverage(owner,'draft-save',write),{version:1});
    await assert.rejects(coverage(owner,'draft-save',{...write,mutationId:randomUUID()}),{status:409});
    const loaded=await coverage(owner,'draft-load',scope) as {draft:typeof snapshot;changed:boolean};assert.deepEqual(loaded.draft,snapshot);assert.equal(loaded.changed,false);
    await assert.rejects(coverage(peer,'draft-load',scope),{status:404});await assert.rejects(coverage(owner,'draft-load',{patientId:other,din}),{status:404});
    await db.withoutActor(tx=>tx.query("UPDATE public.prescriptions SET dosage='10 mg' WHERE id=$1",[rx]));
    const stale=await coverage(owner,'draft-load',scope) as {changed:boolean;current:unknown[];draft:typeof snapshot};assert.equal(stale.changed,true);assert.deepEqual(stale.current,[]);assert.equal(stale.draft.preview,snapshot.preview);
    await assert.rejects(coverage(owner,'draft-save',{...write,version:1,mutationId:randomUUID()}),{status:409});
    await db.withoutActor(tx=>tx.query("INSERT INTO public.consent_directives(physician_id,patient_id,directive,scope,effective_on) VALUES($1,$2,'withhold_records','Synthetic',public.clinic_today())",[owner.userId,patientId]));
    for(const op of ['draft-status','draft-load'])await assert.rejects(coverage(owner,op,scope),{status:409});
    await assert.rejects(coverage(owner,'draft-save',write),{status:409});
    await db.withoutActor(tx=>tx.query('UPDATE public.consent_directives SET withdrawn_on=public.clinic_today() WHERE patient_id=$1',[patientId]));
  });
  it('tracks only a confirmed placed order on the signed note; retries and a second tab cannot create another entry',async()=>{
    const ctx={patientId,noteId},read=async()=>await result(owner,'context',ctx) as {patient:{id:string;identityHash:string};items:{id:string}[]};
    const c=await read();assert.equal(c.patient.id,patientId);assert.deepEqual(c.items,[]);
    await assert.rejects(result(peer,'context',ctx),{status:404});await assert.rejects(result(owner,'context',{...ctx,patientId:other}),{status:404});
    await assert.rejects(result(owner,'context',{...ctx,noteId:unsigned}),{status:404});
    const b={id:randomUUID(),patientId,patientIdentityHash:c.patient.identityHash,version:0,mutationId:randomUUID(),title:'Synthetic test',requestedOn:'2025-01-10',expectedOn:'2025-01-20',plan:'Check for report.',confirmed:true,noteOrder:{noteId,alreadyOrdered:true}};
    await assert.rejects(result(owner,'create',{...b,noteOrder:{noteId,alreadyOrdered:false}}),{status:400});
    await assert.rejects(result(owner,'create',{...b,noteOrder:{noteId:unsigned,alreadyOrdered:true}}),{status:404});
    assert.deepEqual(await result(owner,'create',b),{id:b.id,version:1});assert.deepEqual(await result(owner,'create',b),{id:b.id,version:1});
    await assert.rejects(result(owner,'create',{...b,id:randomUUID(),mutationId:randomUUID(),title:'SYNTHETIC   TEST'}),{status:409});
    assert.deepEqual((await read()).items.map(r=>r.id),[b.id]);
    const {rows}=await db.withActor(owner,tx=>tx.query('SELECT state FROM public.expected_results WHERE patient_id=$1',[patientId]));assert.deepEqual(rows,[{state:'awaiting'}]);
  });
});
