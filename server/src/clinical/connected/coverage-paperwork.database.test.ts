import {before,after,it,describe} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
describe('coverage paperwork source clearance',{skip:!process.env.DATABASE_URL},()=>{
  const owner={userId:randomUUID(),email:randomUUID()+'@test.invalid'},peer={userId:randomUUID(),email:randomUUID()+'@test.invalid'},patientId=randomUUID(),rx=randomUUID();
  let db:typeof import('../../db.js'),act:typeof import('./coverage-paperwork.js').coveragePaperworkAction;
  before(async()=>{db=await import('../../db.js');act=(await import('./coverage-paperwork.js')).coveragePaperworkAction;
    await db.withoutActor(async tx=>{for(const a of [owner,peer])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[a.userId,a.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Coverage')",[patientId,owner.userId]);
      await tx.query("INSERT INTO public.prescriptions(id,physician_id,patient_id,patient_name,medication_name,dosage,frequency) VALUES($1,$2,$3,'Synthetic Coverage','Synthetic Tablet','1 mg','daily')",[rx,owner.userId,patientId]);});});
  after(async()=>{await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.prescriptions WHERE id=$1',[rx]);await tx.query('DELETE FROM public.patients WHERE id=$1',[patientId]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner.userId,peer.userId]]);});await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();});
  it('rechecks ownership, prescription fingerprints and active sharing directives before release',async()=>{
    await assert.rejects(act(peer,'sources',{patientId,page:0}),{status:404});
    const {items}=await act(owner,'sources',{patientId,page:0}) as {items:{id:string;hash:string}[]};assert.equal(items.length,1);
    const sources=items.map(({id,hash})=>({id,hash}));assert.deepEqual(await act(owner,'verify',{patientId,sources}),{verified:true});
    await assert.rejects(act(owner,'verify',{patientId,sources:[{id:rx,hash:'0'.repeat(64)}]}),{status:409});
    await db.withoutActor(tx=>tx.query("INSERT INTO public.consent_directives(physician_id,patient_id,directive,scope,effective_on) VALUES($1,$2,'withhold_records','Synthetic scope',public.clinic_today())",[owner.userId,patientId]));
    await assert.rejects(act(owner,'sources',{patientId,page:0}),{status:409});await assert.rejects(act(owner,'verify',{patientId,sources:[]}),{status:409});
    await db.withoutActor(tx=>tx.query('UPDATE public.consent_directives SET withdrawn_on=public.clinic_today() WHERE patient_id=$1',[patientId]));
    assert.deepEqual(await act(owner,'verify',{patientId,sources}),{verified:true});
  });
});
