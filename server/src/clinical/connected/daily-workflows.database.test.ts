import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
describe('daily clinician workflows',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),conversations:typeof import('./conversations.js'),expected:typeof import('./expected-results.js');
  const owner={userId:randomUUID(),email:`${randomUUID()}@test.local`},other={userId:randomUUID(),email:`${randomUUID()}@test.local`},portal={userId:randomUUID(),email:`${randomUUID()}@test.local`};
  const patient=randomUUID(),second=randomUUID(),root=randomUUID(),incoming=randomUUID(),resultId=randomUUID(),account=randomUUID();
  before(async()=>{db=await import('../../db.js');conversations=await import('./conversations.js');expected=await import('./expected-results.js');
    await db.withoutActor(async tx=>{
      for(const actor of [owner,other,portal])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[actor.userId,actor.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$3,'Synthetic','Inbox','1980-01-02'),($2,$3,'Synthetic','Second','1981-02-03')",[patient,second,owner.userId]);
      await tx.query('INSERT INTO public.patient_portal_accounts(id,patient_id,email,is_active) VALUES($1,$2,$3,true)',[account,patient,portal.email]);
      await tx.query("INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content) VALUES($1,$2,$3,'physician','Synthetic thread','Please contact the clinic.')",[root,patient,owner.userId]);
      await tx.query("INSERT INTO public.lab_results(id,patient_id,physician_id,patient_name,test_name,value,test_date) VALUES($1,$2,$3,'Synthetic Inbox','Synthetic test','10','2026-01-01')",[resultId,patient,owner.userId]);
    });
    await db.withActor(portal,tx=>tx.query("INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content,reply_to_message_id) VALUES($1,$2,$3,'patient','Re: Synthetic thread','I have a question.',$4)",[incoming,patient,owner.userId,root]));
  });
  after(async()=>{await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.patients WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner.userId,other.userId,portal.userId]]);});await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();});
  const read=()=>conversations.conversationAction(owner,'read',{id:root,patientId:patient}) as Promise<any>;
  const body=(r:any)=>({id:root,patientId:patient,version:r.version,threadHash:r.threadHash,patientIdentityHash:r.patientIdentityHash,accountsHash:r.accountsHash,draft:r.draft,state:'resolved',outcome:'Discussed the concern and documented a plan.',confirmed:true,mutationId:randomUUID()});
  it('reads without resolving, marks only displayed inbound messages, and enforces chart/owner scope',async()=>{
    const r=await read();assert.equal(r.state,'needs_action');assert.equal(r.messages.find((m:any)=>m.id===incoming).is_read,false);
    await assert.rejects(conversations.conversationAction(other,'read',{id:root,patientId:patient}),{status:404});await assert.rejects(conversations.conversationAction(owner,'read',{id:root,patientId:second}),{status:404});
    await conversations.conversationAction(owner,'mark-read',{id:root,patientId:patient,messages:[incoming]});assert.equal((await read()).state,'needs_action');
  });
  it('durably saves a proposed disposition without applying it or sending',async()=>{
    const request={...body(await read()),draft:'Synthetic reply wording',confirmed:false};await conversations.conversationAction(owner,'save',request);await conversations.conversationAction(owner,'save',request);
    const r=await read();assert.equal(r.state,'needs_action');assert.equal(r.draftState,'resolved');assert.equal(r.outcome,request.outcome);assert.equal(r.messages.length,2);assert.equal(r.version,1);
    await assert.rejects(conversations.conversationAction(owner,'save',{...request,draft:'changed'}),{status:409});
  });
  it('requires reviewed send, rejects recipient drift and records a single reply on retry',async()=>{
    const request=body(await read());await assert.rejects(conversations.conversationAction(owner,'send',{...request,confirmed:false}),{status:400});
    await db.withoutActor(tx=>tx.query('UPDATE public.patient_portal_accounts SET email=$2 WHERE id=$1',[account,'changed@test.local']));await assert.rejects(conversations.conversationAction(owner,'send',request),{status:409});
    await db.withoutActor(tx=>tx.query('UPDATE public.patient_portal_accounts SET email=$2 WHERE id=$1',[account,portal.email]));
    const sent=await conversations.conversationAction(owner,'send',request) as {messageId:string};assert.deepEqual(await conversations.conversationAction(owner,'send',request),sent);const r=await read();assert.equal(r.state,'waiting_patient');assert.equal(r.draft,'');assert.equal(r.messages.length,3);
    const stale=body(r);await db.withActor(portal,tx=>tx.query("INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content,reply_to_message_id) VALUES($1,$2,$3,'patient','New reply','Another question.',$4)",[randomUUID(),patient,owner.userId,sent.messageId]));
    assert.equal((await read()).state,'needs_action');await assert.rejects(conversations.conversationAction(owner,'status',stale),{status:409});
    const fresh=body(await read());await conversations.conversationAction(owner,'status',fresh);assert.equal((await read()).state,'resolved');
  });
  let expectation:Record<string,unknown>&{id:string};
  it('registers an actual requested test once and validates dates, confirmation and patient identity',async()=>{
    const {patientIdentity,patientIdentityHash}=await import('./shared.js');const identity=await db.withActor(owner,async tx=>patientIdentityHash(await patientIdentity(tx,owner,patient)));
    expectation={id:randomUUID(),patientId:patient,patientIdentityHash:identity,version:0,mutationId:randomUUID(),title:'Synthetic pending test',requestedOn:'2026-01-01',expectedOn:'2026-01-10',plan:'Contact the laboratory if not received.',contact:'',confirmed:true};
    for(const patch of [{confirmed:false},{expectedOn:'2025-12-31'},{requestedOn:'2026-02-30'},{patientIdentityHash:'0'.repeat(64)}])await assert.rejects(expected.expectedResultAction(owner,'create',{...expectation,...patch}));
    const r=await expected.expectedResultAction(owner,'create',expectation);assert.deepEqual(await expected.expectedResultAction(owner,'create',expectation),r);
    await assert.rejects(expected.expectedResultAction(other,'read',{id:expectation.id,patientId:patient}),{status:404});
    const q=await expected.expectedResultAction(owner,'list',{overdueOnly:true}) as any;assert.equal(q.items.length,1);assert.equal(q.items[0].state,'awaiting');
  });
  it('records real contact attempts and requires a fresh same-patient source to match, not complete',async()=>{
    const b={...expectation,version:1,mutationId:randomUUID(),contact:'Called the lab; report is pending.'};await expected.expectedResultAction(owner,'contact',b);
    const source=await expected.expectedResultAction(owner,'source',{patientId:patient,kind:'lab',sourceId:resultId}) as {hash:string};
    await assert.rejects(expected.expectedResultAction(owner,'source',{patientId:second,kind:'lab',sourceId:resultId}),{status:404});
    const match={...b,version:2,mutationId:randomUUID(),kind:'lab',sourceId:resultId,sourceHash:source.hash};
    await db.withActor(owner,tx=>tx.query("UPDATE public.lab_results SET value='11' WHERE id=$1",[resultId]));await assert.rejects(expected.expectedResultAction(owner,'match',match),{status:409});
    const current=await expected.expectedResultAction(owner,'source',{patientId:patient,kind:'lab',sourceId:resultId}) as {hash:string};await expected.expectedResultAction(owner,'match',{...match,sourceHash:current.hash});
    const r=await expected.expectedResultAction(owner,'read',{id:b.id,patientId:patient}) as any;assert.equal(r.item.state,'matched');assert.equal(r.history.length,3);assert.equal((await db.withActor(owner,tx=>tx.query('SELECT id FROM public.result_followthrough WHERE source_id=$1',[resultId]))).rowCount,0);
    await expected.expectedResultAction(owner,'reopen',{...b,version:3,mutationId:randomUUID(),plan:'Matched to an incorrect report; await the intended test.'});assert.equal((await expected.expectedResultAction(owner,'read',{id:b.id,patientId:patient}) as any).item.state,'awaiting');
  });
});
