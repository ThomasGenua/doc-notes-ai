import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

/** Lowercase sha256-shaped filler for the request_hash/scope/hash columns. */
const hash64=(fill='a')=>fill.repeat(64);

describe('visit document drafts and research threads — restricted database',{skip:!process.env.DATABASE_ADMIN_URL},()=>{
  const owner={userId:randomUUID(),email:randomUUID()+'@test.invalid'},peer={userId:randomUUID(),email:randomUUID()+'@test.invalid'};
  const patientId=randomUUID(),noteId=randomUUID(),secondNoteId=randomUUID();
  let db:typeof import('../../db.js'),visitDocuments:typeof import('./visit-documents.js').visitDocumentAction,researchDeep:typeof import('./research-deep.js').researchDeepAction;
  type Actor=import('../../db.js').Actor;
  const visit=(actor:Actor,action:string,body:unknown)=>visitDocuments(actor,action,body);
  const research=(actor:Actor,action:string,body:unknown)=>researchDeep(actor,action,body);
  const draftBody=(id:string,overrides:Record<string,unknown>={})=>({
    id,noteId,patientId,kind:'referral',title:'Synthetic referral letter',
    requestPrompt:'Draft a synthetic referral letter.',content:'Synthetic draft content v1.',
    expectedVersion:0,mutationId:randomUUID(),...overrides,
  });
  const threadPayload=(overrides:Record<string,unknown>={})=>({
    question:'Do synthetic agents reduce synthetic risk?',
    queryUsed:'synthetic[Title/Abstract]',
    sources:[{pmid:'12345678',title:'Synthetic source',journal:'Synthetic journal',date:'2025',
      url:'https://pubmed.ncbi.nlm.nih.gov/12345678/',hash:hash64()}],
    turns:[{question:'Synthetic follow-up question?',mode:'local',claims:[]}],
    ...overrides,
  });
  const threadBody=(id:string,overrides:Record<string,unknown>={})=>({
    id,title:'Synthetic literature thread',mode:'cited_chat',payload:threadPayload(),
    expectedVersion:0,mutationId:randomUUID(),confirmed:true,noPatientData:true,...overrides,
  });
  before(async()=>{
    db=await import('../../db.js');visitDocuments=(await import('./visit-documents.js')).visitDocumentAction;researchDeep=(await import('./research-deep.js')).researchDeepAction;
    await db.withoutActor(async tx=>{
      for(const a of [owner,peer])await tx.query('INSERT INTO public.users(id,email) VALUES($1,$2)',[a.userId,a.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Draft')",[patientId,owner.userId]);
      await tx.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes) VALUES($1,$3,$4,'Synthetic Draft','Synthetic assessment. Synthetic plan.'),($2,$3,$4,'Synthetic Draft','Synthetic assessment. Synthetic plan.')",[noteId,secondNoteId,owner.userId,patientId]);
    });
  });
  after(async()=>{try{if(db)await db.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");
    await tx.query('DELETE FROM public.patient_notes WHERE id=ANY($1::uuid[])',[[noteId,secondNoteId]]);
    await tx.query('DELETE FROM public.patients WHERE id=$1',[patientId]);
    await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])',[[owner.userId,peer.userId]]);});}
    finally{await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();}});

  // A. visitDocumentAction round trip
  it('saves version 1, lists it, updates to version 2 and deletes idempotently',async()=>{
    const id=randomUUID(),body=draftBody(id);
    const saved=await visit(owner,'save',body) as {item:{version:number;content:string}};
    assert.equal(saved.item.version,1);
    const {items}=await visit(owner,'list',{noteId}) as {items:Array<{id:string;kind:string;title:string;requestPrompt:string;content:string;version:number}>};
    const item=items.find(r=>r.id===id)!;
    assert.deepEqual({kind:item.kind,title:item.title,requestPrompt:item.requestPrompt,content:item.content,version:item.version},
      {kind:'referral',title:'Synthetic referral letter',requestPrompt:'Draft a synthetic referral letter.',content:'Synthetic draft content v1.',version:1});
    const updated=await visit(owner,'save',{...body,expectedVersion:1,mutationId:randomUUID(),content:'Synthetic draft content v2.'}) as {item:{version:number;content:string}};
    assert.equal(updated.item.version,2);assert.equal(updated.item.content,'Synthetic draft content v2.');
    assert.deepEqual(await visit(owner,'delete',{id,noteId,expectedVersion:2,mutationId:randomUUID()}),{deleted:true});
    const afterDelete=await visit(owner,'list',{noteId}) as {items:Array<{id:string}>};
    assert.equal(afterDelete.items.some(r=>r.id===id),false);
    assert.deepEqual(await visit(owner,'delete',{id,noteId,expectedVersion:2,mutationId:randomUUID()}),{deleted:true});
  });

  it('reports a visit note the caller does not own as 404, not 403',async()=>{
    await assert.rejects(visit(peer,'list',{noteId}),{status:404,message:'Visit note not found.'});
  });

  // B. Optimistic concurrency
  it('refuses a stale expectedVersion and leaves the stored draft untouched',async()=>{
    const id=randomUUID();
    await visit(owner,'save',draftBody(id));
    await assert.rejects(visit(owner,'save',{...draftBody(id),expectedVersion:0,mutationId:randomUUID(),content:'Synthetic stale rewrite.'}),{status:409});
    const stored=await db.withoutActor(tx=>tx.query<{version:number;content:string}>('SELECT version,content FROM private.visit_document_drafts WHERE id=$1',[id]));
    assert.deepEqual(stored.rows,[{version:1,content:'Synthetic draft content v1.'}]);
  });

  it('refuses to move an existing draft onto a different visit note',async()=>{
    const id=randomUUID();
    await visit(owner,'save',draftBody(id));
    await assert.rejects(visit(owner,'save',{...draftBody(id),noteId:secondNoteId,expectedVersion:1,mutationId:randomUUID()}),
      {status:409,message:'This draft belongs to a different visit note.'});
  });

  // C. Idempotent retry
  it('replays an identical retry without a second row or a second audit entry',async()=>{
    const id=randomUUID(),body=draftBody(id);
    const first=await visit(owner,'save',body) as {item:{version:number}};
    const retry=await visit(owner,'save',body) as {item:{version:number}};
    assert.equal(first.item.version,1);assert.equal(retry.item.version,1);
    const rows=await db.withoutActor(tx=>tx.query('SELECT id FROM private.visit_document_drafts WHERE id=$1',[id]));
    assert.equal(rows.rowCount,1);
    const audited=await db.withoutActor(tx=>tx.query<{n:number}>("SELECT count(*)::int AS n FROM public.audit_logs WHERE physician_id=$1 AND table_name='visit_document_drafts' AND record_id=$2 AND action='insert'",[owner.userId,id]));
    assert.equal(audited.rows[0]!.n,1);
  });

  it('refuses a reused mutationId whose contents changed and writes nothing',async()=>{
    const id=randomUUID(),body=draftBody(id);
    await visit(owner,'save',body);
    await assert.rejects(visit(owner,'save',{...body,content:'Synthetic changed retry.'}),
      {status:409,message:'Retry contents changed for this document draft.'});
    const stored=await db.withoutActor(tx=>tx.query<{version:number;content:string}>('SELECT version,content FROM private.visit_document_drafts WHERE id=$1',[id]));
    assert.deepEqual(stored.rows,[{version:1,content:'Synthetic draft content v1.'}]);
    const audited=await db.withoutActor(tx=>tx.query<{n:number}>("SELECT count(*)::int AS n FROM public.audit_logs WHERE physician_id=$1 AND table_name='visit_document_drafts' AND record_id=$2",[owner.userId,id]));
    assert.equal(audited.rows[0]!.n,1);
  });

  // D. Audit
  it('writes exactly one insert, update and delete audit row for a draft',async()=>{
    const id=randomUUID(),body=draftBody(id);
    await visit(owner,'save',body);
    await visit(owner,'save',{...body,expectedVersion:1,mutationId:randomUUID(),content:'Synthetic draft content v2.'});
    await visit(owner,'delete',{id,noteId,expectedVersion:2,mutationId:randomUUID()});
    const counts=await db.withoutActor(tx=>tx.query<{action:string;n:number}>(
      `SELECT action, count(*)::int AS n FROM public.audit_logs
        WHERE physician_id=$1 AND table_name='visit_document_drafts' AND record_id=$2
        GROUP BY action ORDER BY action`,[owner.userId,id]));
    assert.deepEqual(counts.rows,[{action:'delete',n:1},{action:'insert',n:1},{action:'update',n:1}]);
    const actors=await db.withoutActor(tx=>tx.query<{actor_id:string}>(
      "SELECT DISTINCT actor_id FROM public.audit_logs WHERE physician_id=$1 AND table_name='visit_document_drafts' AND record_id=$2",[owner.userId,id]));
    assert.deepEqual(actors.rows,[{actor_id:owner.userId}]);
  });

  // E. Cross-physician denial — action layer and RLS
  it('denies a peer physician through the action and through row-level security',async()=>{
    const id=randomUUID(),body=draftBody(id);
    await visit(owner,'save',body);
    await assert.rejects(visit(peer,'list',{noteId}),{status:404});
    await assert.rejects(visit(peer,'save',{...body,expectedVersion:1,mutationId:randomUUID(),title:'Synthetic peer overwrite'}),{status:404});
    await visit(peer,'delete',{id,noteId,expectedVersion:1,mutationId:randomUUID()});
    assert.equal((await db.withoutActor(tx=>tx.query('SELECT id FROM private.visit_document_drafts WHERE id=$1',[id]))).rowCount,1);
    assert.equal((await db.withActor(peer,tx=>tx.query('SELECT id FROM private.visit_document_drafts WHERE id=$1',[id]))).rowCount,0);
    assert.equal((await db.withActor(peer,tx=>tx.query("UPDATE private.visit_document_drafts SET title='Synthetic forged rewrite' WHERE id=$1",[id]))).rowCount,0);
    assert.equal((await db.withActor(peer,tx=>tx.query('DELETE FROM private.visit_document_drafts WHERE id=$1',[id]))).rowCount,0);
    await assert.rejects(db.withActor(peer,tx=>tx.query(
      `INSERT INTO private.visit_document_drafts(id,physician_id,patient_id,note_id,kind,title,request_prompt,content,mutation_id,request_hash)
       VALUES($1,$2,$3,$4,'custom','Synthetic forged draft','Synthetic forged request','Synthetic forged content',$5,$6)`,
      [randomUUID(),owner.userId,patientId,noteId,randomUUID(),hash64()])),/row-level security/i);
    assert.equal((await db.withoutActor(tx=>tx.query('SELECT id FROM private.visit_document_drafts WHERE id=$1',[id]))).rowCount,1);
    const role=(await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
    assert.deepEqual(role,{rolsuper:false,rolbypassrls:false});
  });

  it('stores only private public-reference lists with replay and stale-edit protection', async () => {
    const id=randomUUID();
    const entry={pmid:'123',title:'Synthetic paper',hash:hash64(),starred:true,read:false};
    const body={id,title:'Reading list',entries:[entry],mutationId:randomUUID(),expectedVersion:0,noPatientData:true};
    for (const invalid of [{noPatientData:false},{entries:[entry,entry]},{entries:[{...entry,abstract:'unexpected'}]}]) {
      await assert.rejects(research(owner,'collection-save',{...body,...invalid}),{status:400});
    }
    assert.deepEqual(await research(owner,'collection-save',body),{id,version:1});
    assert.deepEqual(await research(owner,'collection-save',body),{id,version:1});
    await assert.rejects(research(owner,'collection-save',{...body,title:'Changed replay'}),{status:409});
    assert.deepEqual(await research(peer,'collection-list',{}),{items:[]});
    assert.equal((await db.withActor(peer,tx=>tx.query('SELECT id FROM private.research_collections WHERE id=$1',[id]))).rowCount,0);
    const update={...body,entries:[{...entry,read:true}],expectedVersion:1,mutationId:randomUUID()};
    await assert.rejects(research(peer,'collection-save',update),{status:409});
    const edits=await Promise.allSettled([research(owner,'collection-save',update),
      research(owner,'collection-save',{...update,mutationId:randomUUID()})]);
    assert.equal(edits.filter(e=>e.status==='fulfilled').length,1);
    assert.equal(edits.find(e=>e.status==='rejected')?.reason.status,409);
    const lists=await research(owner,'collection-list',{}) as {items:{entries:unknown;version:number}[]};
    assert.deepEqual(lists.items[0]?.entries,update.entries);
    assert.equal(lists.items[0]?.version,2);
    await assert.rejects(research(owner,'collection-delete',{id,confirmed:true,expectedVersion:1}),{status:409});
    await assert.rejects(research(peer,'collection-delete',{id,confirmed:true,expectedVersion:2}),{status:409});
    await research(owner,'collection-delete',{id,confirmed:true,expectedVersion:2});
    assert.deepEqual(await research(owner,'collection-list',{}),{items:[]});
  });

  it('rejects a saved selection outside the thread and duplicate selections',async()=>{
    for(const selected of [['12345678','12345678'],['999']]) {
      await assert.rejects(research(owner,'thread-save',threadBody(randomUUID(),{payload:threadPayload({selected})})),{status:400});
    }
  });

  // F. researchDeepAction threads
  it('saves, replays, refuses stale versions, archives and hides research threads',async()=>{
    const id=randomUUID(),body=threadBody(id,{payload:threadPayload({selected:['12345678']})});
    assert.deepEqual(await research(owner,'thread-save',body),{id,version:1});
    assert.deepEqual(await research(owner,'thread-save',body),{id,version:1});
    await assert.rejects(research(owner,'thread-save',{...threadBody(id),expectedVersion:0,mutationId:randomUUID(),title:'Synthetic renamed thread'}),
      {status:409,message:'This research thread changed in another tab. Reload before saving.'});
    const listed=await research(owner,'thread-list',{archived:false}) as {items:Array<{id:string;version:number;archived:boolean}>};
    assert.deepEqual(listed.items.map(r=>({id:r.id,version:r.version,archived:r.archived})),[{id,version:1,archived:false}]);
    assert.deepEqual(await research(owner,'thread-archive',{id,archived:true,expectedVersion:1,mutationId:randomUUID()}),{id,version:2});
    const open=await research(owner,'thread-list',{archived:false}) as {items:Array<{id:string}>};
    assert.equal(open.items.some(r=>r.id===id),false);
    const archived=await research(owner,'thread-list',{archived:true}) as {items:Array<{id:string;archived:boolean}>};
    assert.deepEqual(archived.items.map(r=>({id:r.id,archived:r.archived})),[{id,archived:true}]);
    await assert.rejects(research(owner,'thread-archive',{id,archived:false,expectedVersion:1,mutationId:randomUUID()}),
      {status:409,message:'Research thread changed. Reload before archiving.'});
    const stored=await db.withoutActor(tx=>tx.query<{version:number;archived:boolean}>('SELECT version,archived FROM private.research_threads WHERE id=$1',[id]));
    assert.deepEqual(stored.rows,[{version:2,archived:true}]);
  });

  it('denies a peer physician any view or archive of a research thread',async()=>{
    const id=randomUUID();
    await research(owner,'thread-save',threadBody(id));
    const peerList=await research(peer,'thread-list',{archived:false}) as {items:Array<{id:string}>};
    assert.deepEqual(peerList.items,[]);
    await assert.rejects(research(peer,'thread-archive',{id,archived:true,expectedVersion:1,mutationId:randomUUID()}),
      {status:404,message:'Research thread not found.'});
    const stored=await db.withoutActor(tx=>tx.query<{archived:boolean}>('SELECT archived FROM private.research_threads WHERE id=$1',[id]));
    assert.deepEqual(stored.rows,[{archived:false}]);
  });

  it('rejects a research thread payload outside the schema and stores nothing',async()=>{
    const tooMany=randomUUID();
    await assert.rejects(research(owner,'thread-save',threadBody(tooMany,{payload:threadPayload({turns:Array.from({length:21},()=>({question:'Synthetic follow-up question?',mode:'local',claims:[]}))})})),
      {status:400,message:'Invalid workflow fields. Check required values and limits.'});
    const extra=randomUUID();
    await assert.rejects(research(owner,'thread-save',threadBody(extra,{payload:threadPayload({extraKey:'not allowed'})})),{status:400});
    const stored=await db.withoutActor(tx=>tx.query('SELECT id FROM private.research_threads WHERE id=ANY($1::uuid[])',[[tooMany,extra]]));
    assert.equal(stored.rowCount,0);
  });

  // G. Documentation rules
  it('accepts the new presentation-only rules and rejects an unknown rule id',async()=>{
    const scope=hash64('b');
    await db.withActor(owner,async tx=>{
      for(const rule of ['numbered-plan','concise-vitals-line']){
        await tx.query('INSERT INTO public.physician_documentation_observations(physician_id,scope_key,language,rule_id,encounter_key) VALUES($1,$2,$3,$4,$5)',
          [owner.userId,scope,'en',rule,randomUUID().replace(/-/g,'').padEnd(64,'0')]);
        await tx.query('INSERT INTO public.physician_documentation_preferences(physician_id,scope_key,language,rule_id,mutation_id) VALUES($1,$2,$3,$4,$5)',
          [owner.userId,scope,'en',rule,randomUUID()]);
      }
    });
    const rules=async(table:string)=>(await db.withoutActor(tx=>tx.query<{rule_id:string}>(`SELECT rule_id FROM ${table} WHERE physician_id=$1 ORDER BY rule_id`,[owner.userId]))).rows.map(r=>r.rule_id);
    assert.deepEqual(await rules('public.physician_documentation_observations'),['concise-vitals-line','numbered-plan']);
    assert.deepEqual(await rules('public.physician_documentation_preferences'),['concise-vitals-line','numbered-plan']);
    await assert.rejects(db.withActor(owner,tx=>tx.query(
      "INSERT INTO public.physician_documentation_observations(physician_id,scope_key,language,rule_id,encounter_key) VALUES($1,$2,'en','synthetic-unknown-rule',$3)",
      [owner.userId,scope,hash64('c')])),/rule_id_check/);
    await assert.rejects(db.withActor(owner,tx=>tx.query(
      "INSERT INTO public.physician_documentation_preferences(physician_id,scope_key,language,rule_id,mutation_id) VALUES($1,$2,'en','synthetic-unknown-rule',$3)",
      [owner.userId,scope,randomUUID()])),/rule_id_check/);
  });
});
