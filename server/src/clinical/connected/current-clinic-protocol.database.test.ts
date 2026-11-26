import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
test('returns only current rights-cleared playbooks for an active provider, never a hidden or outdated successor fallback',{skip:!process.env.DATABASE_URL},async t=>{
  const db=await import('../../db.js'),{workbenchLibraryAction:act}=await import('./workbench-library.js');
  const ids=[randomUUID(),randomUUID(),randomUUID()],clinic=randomUUID(),actor={userId:ids[0]!,email:'author@test.invalid'},member={userId:ids[1]!,email:'member@test.invalid'},outside={userId:ids[2]!,email:'outside@test.invalid'};
  t.after(async()=>{try{await db.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.workbench_library WHERE physician_id=$1',[actor.userId]);await tx.query('DELETE FROM public.practices WHERE id=$1',[clinic]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[ids]);});}finally{await db.pool.end();if(db.pool!==db.adminPool)await db.adminPool.end();}});
  const day=await db.withoutActor(async tx=>{
    for(const id of ids)await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[id,id+'@test.invalid']);
    await tx.query("INSERT INTO public.practices(id,name) VALUES($1,'Synthetic clinic')",[clinic]);
    for(const id of ids.slice(0,2))await tx.query("INSERT INTO public.practice_members(practice_id,user_id,role) VALUES($1,$2,'provider')",[clinic,id]);
    return (await tx.query('SELECT public.clinic_today()::text AS now,(public.clinic_today()+30)::text AS later')).rows[0];
  });
  const familyId=randomUUID(),content={body:'Synthetic example. Confirm the destination.',sourceUrl:'https://example.invalid/fixture',revision:'v1',province:'Ontario',owner:'Synthetic clinic',publishedOn:day.now,reviewBy:day.later,approvalReference:'synthetic test only',permissionConfirmed:true,noPatientData:true,steps:[],requiredSources:[]};
  const first={id:randomUUID(),familyId,previousVersion:0,kind:'playbook',name:'Referral workflow',practiceId:clinic,content,approved:true,confirmed:true};
  const read=async(who=member)=>(await act(who,'clinic-protocols',{practiceId:clinic}) as {sources:{id:string}[]}).sources.map(r=>r.id);
  await act(actor,'save',first);assert.deepEqual(await read(),[first.id]);await assert.rejects(read(outside),{status:403});
  await assert.rejects(act(member,'clinic-protocols',{practiceId:clinic,question:'must not cross the wire'}));
  await act(actor,'save',{...first,id:randomUUID(),practiceId:null,approved:false,previousVersion:1});assert.deepEqual(await read(),[]);
  const third={...first,id:randomUUID(),previousVersion:2};await act(actor,'save',third);assert.deepEqual(await read(),[third.id]);
  await act(actor,'withdraw',{id:third.id,confirmed:true});assert.deepEqual(await read(),[]);
  await db.withoutActor(tx=>tx.query('UPDATE public.practice_members SET is_active=false WHERE practice_id=$1 AND user_id=$2',[clinic,member.userId]));
  await assert.rejects(read(),{status:403});
});
