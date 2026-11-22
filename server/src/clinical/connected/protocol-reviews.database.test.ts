import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Actor} from '../../db.js';
import type {ResearchSource} from './research.js';
describe('protocol change review on restricted PostgreSQL',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),protocols:typeof import('./protocol-reviews.js'),library:typeof import('./workbench-library.js'),research:typeof import('./research.js');
  const owner={userId:randomUUID(),email:randomUUID()+'@test.invalid'},peer={userId:randomUUID(),email:randomUUID()+'@test.invalid'};
  const practice=randomUUID(),makeSource=(id:string,change='')=>research.parseMedline('PMID- '+id+'\nTI  - Synthetic paper '+id+'\nAB  - '+(change||'Original')+' abstract.\n'+(change?'EIN - Synthetic correction '+change+'\n':''),[id])[0]!;
  type Version={protocolId:string;protocolHash:string};
  const act=<T>(actor:Actor,action:string,body:unknown,fetch?:(owner:string,id:string)=>Promise<ResearchSource>)=>protocols.protocolReviewAction(actor,action,body,fetch) as Promise<T>;
  async function newProtocol():Promise<Version>{
    const protocolId=randomUUID();const r=await library.workbenchLibraryAction(owner,'save',{id:protocolId,familyId:randomUUID(),previousVersion:0,kind:'playbook',name:'Synthetic clinic protocol',practiceId:practice,
      content:{body:'Synthetic protocol',sourceUrl:'https://example.test/synthetic-protocol',revision:'Pilot 1',province:'Ontario',owner:'Synthetic clinician',publishedOn:'2025-01-01',reviewBy:'2099-01-01',approvalReference:'Synthetic test fixture',permissionConfirmed:true,noPatientData:true,steps:[],requiredSources:[]},approved:true,confirmed:true}) as {hash:string};
    return {protocolId,protocolHash:r.hash};
  }
  async function link(v:Version,pmid:string){
    const fetch=async()=>makeSource(pmid);const req={...v,pmid,confirmed:true};
    const preview=await act<{snapshot:{hash:string}}>(owner,'preview',req,fetch);
    await act(owner,'link',{...req,sourceHash:preview.snapshot.hash},fetch);
    return (await act<{id:string;pmid:string}[]>(owner,'links',v)).find(r=>r.pmid===pmid)!.id;
  }
  const due=(id:string)=>db.withoutActor(tx=>tx.query('UPDATE private.protocol_source_links SET due_at=now() WHERE id=$1',[id]));
  type Item={id:string;revision:number;protocol_id:string;version:number;changes:Record<string,{cited:{hash:string};from:{hash:string};to:{hash:string;notices:string[]};intermediate?:{notices:string[]}}>};
  const queue=async(actor:Actor,reviewed=false)=>(await act<{items:Item[]}>(actor,'queue',{reviewed})).items;
  before(async()=>{db=await import('../../db.js');protocols=await import('./protocol-reviews.js');library=await import('./workbench-library.js');research=await import('./research.js');
    await db.withoutActor(async tx=>{for(const u of [owner,peer])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[u.userId,u.email]);
      await tx.query("INSERT INTO public.practices(id,name,created_by) VALUES($1,'Synthetic protocol clinic',$2)",[practice,owner.userId]);
      await tx.query("INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'owner',true),($1,$3,'provider',true)",[practice,owner.userId,peer.userId]);});});
  after(async()=>{await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.workbench_library WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.practices WHERE id=$1',[practice]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner.userId,peer.userId]]);});await db?.pool.end();if(db?.pool!==db?.adminPool)await db?.adminPool.end();});
  it('checks exact versions, merges changed PMIDs into one owner task, rejects stale review and keeps history',async()=>{
    const v=await newProtocol();let called=false;
    await assert.rejects(act(peer,'preview',{...v,pmid:'123',confirmed:true},async()=>{called=true;return makeSource('123');}),{status:404});assert.equal(called,false);
    await assert.rejects(act(owner,'link',{...v,pmid:'123',sourceHash:'a'.repeat(64),confirmed:true},async()=>makeSource('123')),{status:409});
    const a=await link(v,'123'),b=await link(v,'456');assert.equal(await link(v,'123'),a);
    assert.deepEqual((await act<{items:unknown[]}>(peer,'protocols',{})).items,[]);
    assert.deepEqual(await act(owner,'version',v),{current:true,body:'Synthetic protocol'});await assert.rejects(act(peer,'version',v),{status:404});
    await due(a);await protocols.runProtocolSourceReviews(async(_,id)=>makeSource(id),a);assert.equal((await queue(owner)).length,0);
    await due(a);await protocols.runProtocolSourceReviews(async(who,id)=>{assert.equal(who,owner.userId);return makeSource(id,'A');},a);
    const first=(await queue(owner))[0]!;assert.equal(first.protocol_id,v.protocolId);assert.equal(first.version,1);
    await due(b);await protocols.runProtocolSourceReviews(async(_,id)=>makeSource(id,'B'),b);
    await due(a);await protocols.runProtocolSourceReviews(async(_,id)=>makeSource(id,'A'),a);
    const [task]=await queue(owner);assert.equal(task!.id,first.id);assert.equal(task!.revision,2);
    assert.deepEqual(Object.keys(task!.changes).sort(),['123','456']);assert.deepEqual(task!.changes['123']!.to.notices,['EIN: Synthetic correction A']);
    assert.equal(task!.changes['123']!.from.hash,makeSource('123').hash);assert.equal((await queue(peer)).length,0);
    assert.equal((await db.withActor(peer,tx=>tx.query('SELECT * FROM private.protocol_source_links WHERE protocol_id=$1',[v.protocolId]))).rowCount,0);
    await assert.rejects(act(peer,'review',{id:task!.id,revision:2,confirmed:true}),{status:409});
    await assert.rejects(act(owner,'review',{id:task!.id,revision:1,confirmed:true}),{status:409});
    await act(owner,'review',{id:task!.id,revision:2,confirmed:true});assert.equal((await queue(owner)).length,0);assert.equal((await queue(owner,true))[0]!.id,task!.id);
    await due(a);await protocols.runProtocolSourceReviews(async(_,id)=>makeSource(id,'C'),a);
    const newer=(await queue(owner))[0]!;assert.notEqual(newer.id,task!.id);assert.equal(newer.changes['123']!.from.hash,makeSource('123','A').hash);
    assert.equal(newer.changes['123']!.cited.hash,makeSource('123').hash);
    await due(a);await protocols.runProtocolSourceReviews(async(_,id)=>makeSource(id,'A'),a);
    const reverted=(await queue(owner))[0]!.changes['123']!;assert.equal(reverted.from.hash,reverted.to.hash);
    assert.deepEqual(reverted.intermediate!.notices,['EIN: Synthetic correction C']);
  });
  it('does not advance on retrieval failure or create a task after unlink, withdrawal or loss of membership',async()=>{
    const v=await newProtocol(),first=await link(v,'111');await due(first);
    assert.deepEqual(await protocols.runProtocolSourceReviews(async()=>{throw Error('synthetic');},first),{failed:1,checked:0});
    assert.equal((await act<{retrying:boolean}[]>(owner,'links',v))[0]?.retrying,true);await due(first);
    await protocols.runProtocolSourceReviews(async(_,id)=>{await act(owner,'unlink',{...v,linkId:first,confirmed:true});return makeSource(id,'late');},first);
    assert.equal((await queue(owner)).some(t=>t.protocol_id===v.protocolId),false);
    const second=await link(v,'222');await due(second);await library.workbenchLibraryAction(owner,'withdraw',{id:v.protocolId,confirmed:true});
    assert.deepEqual(await act(owner,'version',v),{current:false,body:null});
    let calls=0;const fetch=async(_owner:string,id:string)=>{calls++;return makeSource(id,'changed');};
    await protocols.runProtocolSourceReviews(fetch,second);assert.equal(calls,0);
    await assert.rejects(act(owner,'preview',{...v,pmid:'222',confirmed:true},fetch),{status:404});
    const next=await newProtocol(),third=await link(next,'333');await due(third);
    await db.withoutActor(tx=>tx.query('UPDATE public.practice_members SET is_active=false WHERE practice_id=$1 AND user_id=$2',[practice,owner.userId]));
    await protocols.runProtocolSourceReviews(fetch,third);assert.equal(calls,0);
  });
});
