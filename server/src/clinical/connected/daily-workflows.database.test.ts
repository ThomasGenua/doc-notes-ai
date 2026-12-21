import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
interface Thread{state:string;version:number;threadHash:string;patientIdentityHash:string;accountsHash:string;draft:string;draftState:string;outcome:string;followUpOn:string|null;draftFollowUpOn:string|null;messages:Array<{id:string;is_read:boolean}>}
interface Page{items:Array<{id:string;state?:string;kind?:string;follow_up_due?:boolean;linked_task_id?:string|null}>;nextCursor:string|null}
interface Item{item:{id:string;state:string}}
interface Expectation extends Item{history:unknown[]}
interface Tracked extends Item{responseDraft:{version:number};sourceStamp:string}
interface Prepared{existingId:string|null;kind:string;sourceId:string;source:{hash:string}}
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
  const read=()=>conversations.conversationAction(owner,'read',{id:root,patientId:patient}) as Promise<Thread>;
  const body=(r:Thread)=>({id:root,patientId:patient,version:r.version,threadHash:r.threadHash,patientIdentityHash:r.patientIdentityHash,accountsHash:r.accountsHash,draft:r.draft,state:'resolved',outcome:'Discussed the concern and documented a plan.',confirmed:true,mutationId:randomUUID()});
  it('reads without resolving, marks only displayed inbound messages, and enforces chart/owner scope',async()=>{
    const r=await read();assert.equal(r.state,'needs_action');assert.equal(r.messages.find(m=>m.id===incoming)?.is_read,false);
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
    const q=await expected.expectedResultAction(owner,'list',{overdueOnly:true}) as Page;assert.equal(q.items.length,1);assert.equal(q.items[0]?.state,'awaiting');
  });
  it('records real contact attempts and requires a fresh same-patient source to match, not complete',async()=>{
    const b={...expectation,version:1,mutationId:randomUUID(),contact:'Called the lab; report is pending.'};await expected.expectedResultAction(owner,'contact',b);
    const source=await expected.expectedResultAction(owner,'source',{patientId:patient,kind:'lab',sourceId:resultId}) as {hash:string};
    await assert.rejects(expected.expectedResultAction(owner,'source',{patientId:second,kind:'lab',sourceId:resultId}),{status:404});
    const match={...b,version:2,mutationId:randomUUID(),kind:'lab',sourceId:resultId,sourceHash:source.hash};
    await db.withActor(owner,tx=>tx.query("UPDATE public.lab_results SET value='11' WHERE id=$1",[resultId]));await assert.rejects(expected.expectedResultAction(owner,'match',match),{status:409});
    const current=await expected.expectedResultAction(owner,'source',{patientId:patient,kind:'lab',sourceId:resultId}) as {hash:string};await expected.expectedResultAction(owner,'match',{...match,sourceHash:current.hash});
    const r=await expected.expectedResultAction(owner,'read',{id:b.id,patientId:patient}) as Expectation;assert.equal(r.item.state,'matched');assert.equal(r.history.length,3);assert.equal((await db.withActor(owner,tx=>tx.query('SELECT id FROM public.result_followthrough WHERE source_id=$1',[resultId]))).rowCount,0);
    await expected.expectedResultAction(owner,'reopen',{...b,version:3,mutationId:randomUUID(),plan:'Matched to an incorrect report; await the intended test.'});assert.equal((await expected.expectedResultAction(owner,'read',{id:b.id,patientId:patient}) as Expectation).item.state,'awaiting');
  });
  it('searches thread text, applies follow-up only on confirmation and orders activity with complete pagination',async()=>{
    const draft={...body(await read()),state:'waiting_patient',followUpOn:'2026-01-15'};
    await conversations.conversationAction(owner,'save',draft);
    assert.equal((await read()).followUpOn,null);assert.equal((await read()).draftFollowUpOn,'2026-01-15');
    await conversations.conversationAction(owner,'status',{...body(await read()),state:'waiting_patient',followUpOn:'2026-01-15'});
    const due=await conversations.conversationAction(owner,'list',{state:'all',query:'Another question.',dueOnly:true}) as Page;
    assert.equal(due.items.length,1);assert.equal(due.items[0]?.id,root);assert.equal(due.items[0]?.follow_up_due,true);
    assert.equal((await conversations.conversationAction(other,'list',{state:'all',query:'Synthetic'}) as Page).items.length,0);
    await db.withoutActor(async tx=>{for(let i=0;i<23;i++)await tx.query("INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content) VALUES($1,$2,$3,'physician','Pagination fixture','Synthetic only.')",[randomUUID(),patient,owner.userId]);});
    const first=await conversations.conversationAction(owner,'list',{state:'all'}) as Page;
    const next=await conversations.conversationAction(owner,'list',{state:'all',cursor:first.nextCursor}) as Page;
    assert.equal(first.items.length,20);assert.equal(next.items.length,4);assert.equal(new Set([...first.items,...next.items].map(r=>r.id)).size,24);assert.equal(next.nextCursor,null);
    await conversations.conversationAction(owner,'status',{...body(await read()),followUpOn:'2026-01-15'});assert.equal((await read()).followUpOn,null);
  });
  it('searches and pages report history beyond fifty items with strict dates and ownership',async()=>{
    await db.withoutActor(async tx=>{for(let i=0;i<55;i++)await tx.query("INSERT INTO public.lab_results(id,patient_id,physician_id,patient_name,test_name,value,test_date) VALUES($1,$2,$3,'Synthetic Inbox',$4,'10','2025-01-01')",[randomUUID(),patient,owner.userId,`History fixture ${i}`]);});
    const ids:string[]=[];let cursor:unknown;
    do{const page=await expected.expectedResultAction(owner,'sources',{patientId:patient,query:'History fixture',from:'2025-01-01',to:'2025-01-01',...(cursor?{cursor}:{})}) as Page;ids.push(...page.items.map(r=>r.id));cursor=page.nextCursor;}while(cursor);
    assert.equal(ids.length,55);assert.equal(new Set(ids).size,55);
    assert.equal((await expected.expectedResultAction(owner,'sources',{patientId:patient,query:'History fixture 54'}) as Page).items.length,1);
    assert.equal((await expected.expectedResultAction(owner,'sources',{patientId:second}) as Page).items.length,0);
    await assert.rejects(expected.expectedResultAction(other,'sources',{patientId:patient}),{status:404});
    await assert.rejects(expected.expectedResultAction(owner,'sources',{patientId:patient,from:'2026-02-30'}),{status:400});
    await assert.rejects(expected.expectedResultAction(owner,'sources',{patientId:patient,from:'2026-02-01',to:'2025-01-01'}),{status:400});
  });
  it('bridges verified matches once, saves unsent responses, and deduplicates only linked tasks',async()=>{
    const {resultAction}=await import('./results.js'),{inboxAction}=await import('./inbox.js');
    const source=await expected.expectedResultAction(owner,'source',{patientId:patient,kind:'lab',sourceId:resultId}) as {hash:string};
    await expected.expectedResultAction(owner,'match',{...expectation,version:4,mutationId:randomUUID(),kind:'lab',sourceId:resultId,sourceHash:source.hash});
    const scope={id:expectation.id,patientId:patient,version:5};const prepared=await expected.expectedResultAction(owner,'prepare',scope) as Prepared;
    assert.equal(prepared.existingId,null);assert.equal((await db.withActor(owner,tx=>tx.query('SELECT id FROM public.result_followthrough WHERE source_id=$1',[resultId]))).rowCount,0);
    const body={id:randomUUID(),patientId:patient,version:0,mutationId:randomUUID(),kind:prepared.kind,sourceId:prepared.sourceId,sourceHash:prepared.source.hash,expectedId:expectation.id,expectedVersion:5,confirmed:true};
    const tracked=await resultAction(owner,'start',body) as Item;assert.equal(tracked.item.state,'received');
    assert.equal((await resultAction(owner,'start',{...body,id:randomUUID(),mutationId:randomUUID()}) as Item).item.id,tracked.item.id);
    assert.equal((await expected.expectedResultAction(owner,'prepare',scope) as Prepared).existingId,tracked.item.id);
    const response={id:tracked.item.id,patientId:patient,version:0,mutationId:randomUUID(),sourceHash:prepared.source.hash,body:'Synthetic unsent patient response.'};
    await resultAction(owner,'save-response',response);await resultAction(owner,'save-response',response);
    const current=await resultAction(owner,'read',{id:tracked.item.id,patientId:patient}) as Tracked;assert.equal(current.responseDraft.version,1);assert.equal(current.item.state,'received');
    await assert.rejects(resultAction(other,'save-response',response),{status:404});await assert.rejects(resultAction(owner,'save-response',{...response,mutationId:randomUUID()}),{status:409});
    const gaps = async () => (await inboxAction(owner,'list',{daily:true,prioritize:true,gapsOnly:true}) as Page).items;
    assert.ok((await gaps()).some(r=>r.id===tracked.item.id));
    await assert.rejects(inboxAction(owner,'list',{prioritize:true,cursor:{due:'2026-01-01',kind:'result',id:tracked.item.id}}));
    const link=await inboxAction(owner,'link-task',{id:randomUUID(),patientId:patient,kind:'result',sourceId:tracked.item.id,sourceStamp:current.sourceStamp,title:'Synthetic linked follow-up',instructions:'Contact through the approved workflow.',dueDate:new Date(Date.now()+3*86400000).toISOString().slice(0,10),confirmed:true}) as {taskId:string};
    assert.equal((await gaps()).some(r=>r.id===tracked.item.id),false);
    const daily=await inboxAction(owner,'list',{daily:true,attentionOnly:false}) as Page;
    assert.ok(daily.items.some(r=>r.kind==='result'&&r.linked_task_id===link.taskId));assert.ok(!daily.items.some(r=>r.kind==='task'&&r.id===link.taskId));
    assert.ok((await inboxAction(owner,'list',{daily:true,kind:'task'}) as Page).items.some(r=>r.id===link.taskId));
    assert.equal((await inboxAction(other,'list',{daily:true}) as Page).items.length,0);
    await db.withActor(owner,tx=>tx.query("UPDATE public.lab_results SET value='12' WHERE id=$1",[resultId]));
    await assert.rejects(expected.expectedResultAction(owner,'prepare',scope),{status:409});
    await assert.rejects(resultAction(owner,'save-response',{...response,version:1,mutationId:randomUUID()}),{status:409});
  });
});
