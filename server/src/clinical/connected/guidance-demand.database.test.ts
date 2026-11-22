import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
describe('clinic topic demand on restricted PostgreSQL',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),action:typeof import('./guidance-demand.js').guidanceDemandAction;
  const actors=Array.from({length:3},()=>({userId:randomUUID(),email:randomUUID()+'@test.invalid'})),[owner,peer,other]=actors as [typeof actors[number],typeof actors[number],typeof actors[number]];
  const practiceId=randomUUID(),request={practiceId,topic:'blood-pressure',confirmed:true};
  before(async()=>{db=await import('../../db.js');action=(await import('./guidance-demand.js')).guidanceDemandAction;
    await db.withoutActor(async tx=>{for(const u of actors)await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[u.userId,u.email]);
      await tx.query("INSERT INTO public.practices(id,name,created_by) VALUES($1,'Synthetic demand clinic',$2)",[practiceId,owner.userId]);
      await tx.query("INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'owner',true),($1,$3,'provider',true)",[practiceId,owner.userId,peer.userId]);});});
  after(async()=>{await db?.withoutActor(async tx=>{await tx.query('DELETE FROM public.practices WHERE id=$1',[practiceId]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[actors.map(a=>a.userId)]);});await db?.pool.end();if(db?.pool!==db?.adminPool)await db?.adminPool.end();});
  it('deduplicates votes, shares counts not names, rejects free text, and enforces membership',async()=>{
    assert.ok((await action(owner,'practices',{})).some(r=>r.id===practiceId));
    await Promise.all([action(owner,'request',request),action(owner,'request',request)]);
    assert.deepEqual(await action(peer,'list',{practiceId}),[{topic:'blood-pressure',total:1,mine:false}]);
    assert.equal((await db.withActor(peer,tx=>tx.query('SELECT * FROM private.guidance_topic_requests WHERE practice_id=$1',[practiceId]))).rowCount,0);
    assert.deepEqual(await action(peer,'request',request),[{topic:'blood-pressure',total:2,mine:true}]);
    await assert.rejects(action(owner,'request',{...request,question:'unwanted'}),{status:400});
    await assert.rejects(action(owner,'request',{...request,topic:'free text'}),{status:400});
    await assert.rejects(action(other,'list',{practiceId}),{status:403});
    assert.deepEqual(await action(owner,'remove',request),[{topic:'blood-pressure',total:1,mine:false}]);
  });
});
