import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Workbench} from './workbench.js';
import type {WorkbenchPayload,LibraryItem,Prepared} from './workbench-model.js';
import type {CareSource as AllCareSource} from './care-cases.js';
type CareSource=Omit<AllCareSource,'kind'>&{kind:Exclude<AllCareSource['kind'],'checkin'>};
describe('clinical workbench — restricted database',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),work:typeof import('./workbench.js'),library:typeof import('./workbench-library.js'),consult:typeof import('./workbench-consults.js');
  const owner={userId:randomUUID(),email:`${randomUUID()}@test.local`},peer={userId:randomUUID(),email:`${randomUUID()}@test.local`},stranger={userId:randomUUID(),email:`${randomUUID()}@test.local`};
  const patient=randomUUID(),second=randomUUID(),noteId=randomUUID(),practice=randomUUID(),wid=randomUUID(),documentId=randomUUID(),rowId=randomUUID();
  let identity:string,source:CareSource,payload:WorkbenchPayload,version=0,resource:LibraryItem;
  const quote='No procedure was performed in this synthetic visit.';
  const call=(action:string,raw:unknown,actor=owner)=>work.workbenchAction(actor,action,raw);
  const read=()=>call('read',{patientId:patient,id:wid}) as Promise<{item:Workbench;candidates:Record<string,Prepared>;unavailable:boolean;history:unknown[]}>;
  const saveBody=()=>({id:wid,patientId:patient,version,mutationId:randomUUID(),patientIdentityHash:identity,confirmed:true,title:'Synthetic workbench',payload});
  async function save(){const result=await call('save',saveBody()) as {version:number};version=result.version;}
  async function mutation(action:string,extra={}){const result=await call(action,{id:wid,patientId:patient,version,mutationId:randomUUID(),patientIdentityHash:identity,confirmed:true,...extra}) as {version:number};version=result.version;}
  const shareBody=()=>({id:randomUUID(),workbenchId:wid,patientId:patient,version,patientIdentityHash:identity,recipientId:peer.userId,practiceId:practice,rowIds:[rowId],days:7,confirmed:true});
  before(async()=>{
    db=await import('../../db.js');work=await import('./workbench.js');library=await import('./workbench-library.js');consult=await import('./workbench-consults.js');
    await db.withoutActor(async tx=>{for(const a of [owner,peer,stranger])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[a.userId,a.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$3,'Synthetic','Workbench','1980-01-01'),($2,$3,'Synthetic','Other','1981-01-01')",[patient,second,owner.userId]);
      await tx.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by) VALUES($1,$2,$3,'Synthetic Workbench',$4,'approved',now(),$2)",[noteId,owner.userId,patient,quote]);
      await tx.query("INSERT INTO public.practices(id,name,created_by) VALUES($1,'Synthetic Workbench Practice',$2)",[practice,owner.userId]);
      await tx.query("INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'owner',true),($1,$3,'provider',true)",[practice,owner.userId,peer.userId]);});
    const cases=await import('./care-cases.js');identity=(await cases.careCaseAction(owner,'context',{patientId:patient}) as {patientIdentityHash:string}).patientIdentityHash;
    source=(await cases.careCaseAction(owner,'source',{patientId:patient,id:noteId,kind:'note'}) as {source:CareSource}).source;
    payload={sources:[{id:source.id,kind:source.kind,hash:source.hash}],library:[],rows:[{id:rowId,date:null,problem:'Synthetic concern',treatment:'',response:'',recommendation:'',question:'What remains unclear?',conflict:true,sourceId:source.id,quote}],documents:[{id:documentId,kind:'referral',title:'Synthetic unsigned draft',body:'Manual preparation only',rowIds:[rowId]}],brief:{question:'',entries:[],disagreements:'',limitations:''},recipeId:null,questions:['Please comment on the selected concern.']};
  });
  after(async()=>{await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.patients WHERE physician_id=$1',[owner.userId]);await tx.query('DELETE FROM public.practices WHERE id=$1',[practice]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[owner,peer,stranger].map(a=>a.userId)]);});await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();});
  it('enforces restricted RLS, ownership, chart identity, exact evidence and source hashes',async()=>{
    const role=(await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
    await assert.rejects(call('save',saveBody(),stranger),{status:404});await assert.rejects(call('save',{...saveBody(),patientIdentityHash:'0'.repeat(64)}),{status:409});
    await assert.rejects(call('save',{...saveBody(),patientId:second}),{status:409});
    await assert.rejects(call('save',{...saveBody(),payload:{...payload,rows:[{...payload.rows[0],quote:'Invented fact'}]}}),{status:422});
    await assert.rejects(call('save',{...saveBody(),payload:{...payload,sources:[{...payload.sources[0],hash:'0'.repeat(64)}]}}),{status:409});
  });
  it('persists versioned preparation with idempotent retries and no generic writes',async()=>{
    const body=saveBody(),result=await call('save',body) as {version:number};version=result.version;assert.deepEqual(await call('save',body),result);
    await assert.rejects(call('save',{...body,title:'Changed retry'}),{status:409});
    await assert.rejects(db.withActor(owner,tx=>tx.query("UPDATE public.clinical_workbenches SET title='Bypass' WHERE id=$1",[wid])));
    assert.equal((await db.withActor(stranger,tx=>tx.query('SELECT id FROM public.clinical_workbenches WHERE id=$1',[wid]))).rowCount,0);
  });
  it('requires explicit application and fresh review, never overwrites signed records',async()=>{
    const current=await read(),candidate=current.candidates[documentId]!;
    await assert.rejects(mutation('approve',{documentId,candidateHash:candidate.hash}),{status:409});
    await mutation('apply',{documentId,candidateHash:candidate.hash});await mutation('approve',{documentId,candidateHash:candidate.hash});
    assert.equal((await read()).item.approvals[documentId],candidate.hash);
    assert.deepEqual(await call('export-draft',{id:wid,patientId:patient,version,documentId,candidateHash:candidate.hash,confirmed:true}),{text:candidate.text,unsigned:true});
    const handoff={id:wid,patientId:patient,version,documentId,candidateHash:candidate.hash,patientIdentityHash:identity,kind:'referral',confirmed:true};
    assert.deepEqual(await call('editor-draft',handoff),{text:candidate.text,unsigned:true});
    await assert.rejects(call('editor-draft',{...handoff,kind:'note'}),{status:409});
    await assert.rejects(call('editor-draft',{...handoff,patientIdentityHash:'0'.repeat(64)}),{status:409});
    await assert.rejects(call('editor-draft',handoff,stranger),{status:404});
    payload={...payload,rows:payload.rows.map(r=>({...r,response:'Clinician-entered synthetic response'}))};await save();
    const changed=await read();assert.deepEqual(changed.item.approvals,{});assert.equal(changed.item.prepared[documentId]!.hash,candidate.hash);assert.notEqual(changed.candidates[documentId]!.hash,candidate.hash);
    await assert.rejects(call('export-draft',{id:wid,patientId:patient,version,documentId,candidateHash:candidate.hash,confirmed:true}),{status:409});
    await assert.rejects(call('editor-draft',handoff),{status:409});
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT notes FROM public.patient_notes WHERE id=$1',[noteId]))).rows[0].notes,quote);
  });
  it('refuses overlong instruction imports without truncating the reviewed text',async()=>{
    const original=payload,rows=Array.from({length:20},()=>({...payload.rows[0]!,id:randomUUID(),problem:'x'.repeat(2000)}));
    payload={...payload,rows,documents:[{...payload.documents[0]!,kind:'instructions',rowIds:rows.map(r=>r.id)}]};await save();
    const candidate=(await read()).candidates[documentId]!;assert.ok(candidate.text.length>30000);await mutation('apply',{documentId,candidateHash:candidate.hash});await mutation('approve',{documentId,candidateHash:candidate.hash});
    await assert.rejects(call('editor-draft',{id:wid,patientId:patient,version,documentId,candidateHash:candidate.hash,patientIdentityHash:identity,kind:'instructions',confirmed:true}),{status:413});
    payload=original;await save();
  });
  it('creates immutable, searchable approved practice knowledge and rejects unapproved evidence',async()=>{
    const id=randomUUID(),body={id,familyId:id,previousVersion:0,kind:'evidence',name:'Synthetic evidence reference',practiceId:practice,approved:true,confirmed:true,content:{body:'Synthetic permitted evidence passage.',sourceUrl:'https://example.test/evidence',revision:'v1',province:'Ontario',owner:'Synthetic clinic',publishedOn:'2026-01-01',reviewBy:'2099-01-01',approvalReference:'Synthetic clinic attestation',permissionConfirmed:true,noPatientData:true,steps:[],requiredSources:[]}};
    await assert.rejects(library.workbenchLibraryAction(owner,'save',{...body,content:{...body.content,approvalReference:''}}),{status:400});
    await library.workbenchLibraryAction(owner,'save',body);const result=await library.workbenchLibraryAction(peer,'list',{query:'Synthetic evidence'}) as {items:LibraryItem[]};resource=result.items.find(i=>i.id===id)!;assert.ok(resource);
    assert.equal((await library.workbenchLibraryAction(stranger,'list',{query:'Synthetic evidence'}) as {items:unknown[]}).items.length,0);
    await assert.rejects(library.workbenchLibraryAction(owner,'save',{...body,name:'Changed immutable version'}),{status:409});
    payload={...payload,library:[{id:resource.id,hash:resource.hash}],brief:{question:'Synthetic evidence question',entries:[{id:randomUUID(),libraryId:resource.id,quote:resource.content.body,summary:'Clinician-authored summary'}],disagreements:'None identified in selected source',limitations:'Synthetic excerpt only'}};await save();
  });
  it('shares only selected rows and questions; recipient cannot access chart or workspace',async()=>{
    const body=shareBody();await assert.rejects(consult.workbenchConsultAction(owner,'create',{...body,recipientId:stranger.userId}),{status:403});
    const created=await consult.workbenchConsultAction(owner,'create',body);assert.deepEqual(await consult.workbenchConsultAction(owner,'create',body),created);const packet=await consult.workbenchConsultAction(peer,'read',{id:body.id}) as {packet:Record<string,unknown>};
    assert.deepEqual(Object.keys(packet.packet).sort(),['notice','patient','questions','rows','title']);assert.equal((packet.packet.rows as unknown[]).length,1);
    await assert.rejects(call('read',{patientId:patient,id:wid},peer),{status:404});assert.equal((await db.withActor(peer,tx=>tx.query('SELECT id FROM public.patients WHERE id=$1',[patient]))).rowCount,0);
    const comment={id:body.id,commentId:randomUUID(),body:'Synthetic colleague comment',confirmed:true};await consult.workbenchConsultAction(peer,'comment',comment);await consult.workbenchConsultAction(peer,'comment',comment);
    const received=await consult.workbenchConsultAction(owner,'read',{id:body.id}) as {comments:unknown[]};assert.equal(received.comments.length,1);
    const {inboxAction}=await import('./inbox.js');
    const inbox=await inboxAction(owner,'list',{daily:true,kind:'workbench'}) as {items:{id:string}[]};assert.ok(inbox.items.some(r=>r.id===wid));
    const peerInbox=await inboxAction(peer,'list',{daily:true,kind:'workbench_consult'}) as {items:{id:string;patient_id:null;title:string}[]};
    assert.ok(peerInbox.items.some(r=>r.id===body.id&&r.patient_id===null&&r.title==='Selected consultation packet'));
    assert.equal((await inboxAction(stranger,'list',{daily:true,kind:'workbench_consult'}) as {items:unknown[]}).items.length,0);
    await assert.rejects(consult.workbenchConsultAction(stranger,'read',{id:body.id}),{status:404});
    await save();await assert.rejects(consult.workbenchConsultAction(peer,'read',{id:body.id}),{status:404});await assert.rejects(consult.workbenchConsultAction(owner,'create',body),{status:409});
  });
  it('revokes packets immediately and requires active verified practice members',async()=>{
    const body=shareBody();await consult.workbenchConsultAction(owner,'create',body);
    await db.withoutActor(tx=>tx.query('UPDATE public.practice_members SET is_active=false WHERE practice_id=$1 AND user_id=$2',[practice,peer.userId]));
    await assert.rejects(consult.workbenchConsultAction(peer,'read',{id:body.id}),{status:404});
    await db.withoutActor(tx=>tx.query('UPDATE public.practice_members SET is_active=true WHERE practice_id=$1 AND user_id=$2',[practice,peer.userId]));
    await consult.workbenchConsultAction(owner,'revoke',{id:body.id,confirmed:true});await assert.rejects(consult.workbenchConsultAction(peer,'read',{id:body.id}),{status:404});
  });
  it('blocks stale versions and approvals when identity or source changes',async()=>{
    await assert.rejects(call('save',{...saveBody(),version:version-1}),{status:409});
    await db.withoutActor(tx=>tx.query("UPDATE public.patients SET last_name='Changed' WHERE id=$1",[patient]));await assert.rejects(call('save',saveBody()),{status:409});
    await db.withoutActor(tx=>tx.query("UPDATE public.patients SET last_name='Workbench' WHERE id=$1",[patient]));
  });
  it('runs only approved preparation steps and invalidates their checks after an edit',async()=>{
    const id=randomUUID(),request={id,familyId:id,previousVersion:0,kind:'recipe',name:'Synthetic preparation recipe',practiceId:null,approved:true,confirmed:true,content:{...resource.content,steps:['review','documents'],requiredSources:['note']}};
    const created=await library.workbenchLibraryAction(owner,'save',request) as {id:string;hash:string};payload={...payload,library:[...payload.library,created].map(({id,hash})=>({id,hash})),recipeId:id};await save();
    await assert.rejects(mutation('review-step',{step:1}),{status:409});await mutation('review-step',{step:0});
    assert.ok((await read()).item.approvals['step:0']);await assert.rejects(mutation('review-step',{step:1}),{status:409});
    const candidate=(await read()).candidates[documentId]!;await mutation('apply',{documentId,candidateHash:candidate.hash});await mutation('approve',{documentId,candidateHash:candidate.hash});await mutation('review-step',{step:0});await mutation('review-step',{step:1});
    assert.ok((await read()).item.approvals['step:1']);await mutation('apply',{documentId,candidateHash:candidate.hash});assert.deepEqual((await read()).item.approvals,{});
    await assert.rejects(mutation('review-step',{step:1}),{status:409});await save();assert.deepEqual((await read()).item.approvals,{});
  });
  it('includes preparation and selected consultation history in patient access exports',async()=>{
    const {collectPatientExport}=await import('../patient-export-data.js');
    const result=await db.withActor(owner,tx=>collectPatientExport(tx,owner.userId,patient));
    assert.ok(result.manifest.included_tables.includes('clinical_workbenches'));assert.equal((result as unknown as {clinical_workbenches:unknown[]}).clinical_workbenches.length,1);
  });
  it('blocks changed source approvals and preserves immutable source chart identity',async()=>{
    const refId=randomUUID();await db.withoutActor(tx=>tx.query("INSERT INTO public.referrals(id,physician_id,patient_id,patient_name,specialist_name,specialty,reason,status) VALUES($1,$2,$3,'Synthetic','Synthetic specialist','Synthetic','Synthetic reason','pending')",[refId,owner.userId,patient]));
    const cases=await import('./care-cases.js');
    async function refresh(){const s=(await cases.careCaseAction(owner,'source',{patientId:patient,id:refId,kind:'referral'}) as {source:CareSource}).source;payload={...payload,sources:[...payload.sources.filter(r=>r.id!==refId),{id:s.id,kind:s.kind,hash:s.hash}]};}
    await refresh();await save();const grant=shareBody();await consult.workbenchConsultAction(owner,'create',grant);
    await db.withoutActor(tx=>tx.query("UPDATE public.referrals SET reason='Changed synthetic reason' WHERE id=$1",[refId]));
    assert.ok((await read() as unknown as {stale:string[]}).stale.includes(refId));await assert.rejects(call('save',saveBody()),{status:409});await assert.rejects(consult.workbenchConsultAction(peer,'read',{id:grant.id}),{status:404});
    await refresh();await save();await assert.rejects(db.withoutActor(tx=>tx.query('UPDATE public.referrals SET patient_id=$2 WHERE id=$1',[refId,second])),/cannot move to another chart/);
    assert.equal((await db.withoutActor(tx=>tx.query("SELECT public.workbench_source_owned('referral',$1,$2,$3) AS ok",[refId,second,owner.userId]))).rows[0].ok,false);
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT public.workbench_available($1) AS ok',[wid]))).rows[0].ok,true);
  });
  it('withholds copied work, history and recipient access after external reference withdrawal',async()=>{
    const body=shareBody();await consult.workbenchConsultAction(owner,'create',body);
    await library.workbenchLibraryAction(owner,'withdraw',{id:resource.id,confirmed:true});
    const result=await read();assert.equal(result.unavailable,true);assert.equal(result.item,null);assert.deepEqual(result.history,[]);
    await assert.rejects(consult.workbenchConsultAction(peer,'read',{id:body.id}),{status:404});await assert.rejects(call('save',saveBody()),{status:409});
    await consult.workbenchConsultAction(owner,'revoke',{id:body.id,confirmed:true});
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT revoked FROM public.workbench_consults WHERE id=$1',[body.id]))).rows[0]?.revoked,true);
  });
  it('recovers the same workbench without laundering withdrawn history or consultation copies',async()=>{
    const {workbenchReconcileAction:reconcile}=await import('./workbench-reconcile.js');
    const scope={id:wid,patientId:patient,patientIdentityHash:identity};
    await assert.rejects(reconcile(stranger,'preview',scope),{status:404});
    const plan=await reconcile(owner,'preview',scope) as {version:number;previewHash:string;changes:{id:string}[]};assert.ok(plan.changes.some(c=>c.id===resource.id));
    const body={...scope,version:plan.version,previewHash:plan.previewHash,mutationId:randomUUID(),reason:'Synthetic withdrawn reference recovery',confirmed:true};
    await assert.rejects(reconcile(owner,'apply',{...body,previewHash:'0'.repeat(64)}),{status:409});
    const saved=await reconcile(owner,'apply',body);assert.deepEqual(await reconcile(owner,'apply',body),saved);
    const recovered=await read();assert.equal(recovered.unavailable,false);assert.equal(recovered.item.id,wid);assert.deepEqual(recovered.item.payload.rows,[]);assert.deepEqual(recovered.item.payload.documents,[]);assert.deepEqual(recovered.item.approvals,{});assert.deepEqual(recovered.item.prepared,{});
    const history=await call('history',{id:wid,patientId:patient}) as {history:{version:number;snapshot:unknown;withheld:boolean}[]};assert.ok(history.history.some(v=>v.withheld&&v.snapshot===null));
    const inaccessible=await db.withActor(owner,tx=>tx.query('SELECT id FROM public.workbench_consults WHERE workbench_id=$1 AND NOT public.workbench_consult_access(id)',[wid]));assert.ok(inaccessible.rows.length);
    for(const packet of inaccessible.rows)await assert.rejects(consult.workbenchConsultAction(owner,'read',{id:packet.id}),{status:404});
    const {collectPatientExport}=await import('../patient-export-data.js');const bundle=await db.withActor(owner,tx=>collectPatientExport(tx,owner.userId,patient));
    assert.ok(!JSON.stringify(bundle).includes('Synthetic permitted evidence passage.'));
  });
  it('keeps saved research private, unapproved and immutable through retries and revision',async()=>{
    const id=randomUUID(),today=(await db.withoutActor(tx=>tx.query('SELECT public.clinic_today()::text AS day'))).rows[0].day;
    const body={id,familyId:id,previousVersion:0,kind:'evidence',name:`Private appraisal ${id}`,practiceId:null,approved:false,confirmed:true,content:{body:'Synthetic reviewed appraisal. Not a clinical recommendation.',sourceUrl:'https://pubmed.ncbi.nlm.nih.gov/123/',revision:'PubMed abstract appraisal',province:'Ontario',owner:'Synthetic clinician',publishedOn:today,reviewBy:today,approvalReference:'',permissionConfirmed:true,noPatientData:true,steps:[],requiredSources:[]}};
    await assert.rejects(library.workbenchLibraryAction(owner,'save',{...body,content:{...body.content,reviewBy:'1900-01-01'}}),{status:400});
    await assert.rejects(library.workbenchLibraryAction(owner,'save',{...body,approved:true}),{status:400});
    const result=await library.workbenchLibraryAction(owner,'save',body) as {id:string;hash:string;version:number};
    assert.deepEqual(await library.workbenchLibraryAction(owner,'save',body),result);
    await assert.rejects(library.workbenchLibraryAction(owner,'save',{...body,content:{...body.content,body:'Changed retry'}}),{status:409});
    const search={kind:'evidence',familyId:id};
    const read=()=>library.workbenchLibraryAction(owner,'list',search) as Promise<{items:Array<LibraryItem&{approved:boolean;practice_id:string|null;withdrawn:boolean}>}>;
    const saved=(await read()).items;assert.equal(saved.length,1);assert.equal(saved[0]!.approved,false);assert.equal(saved[0]!.practice_id,null);assert.equal(saved[0]!.content.body,body.content.body);
    for(const actor of [peer,stranger]){
      assert.equal((await library.workbenchLibraryAction(actor,'list',search) as {items:unknown[]}).items.length,0);
      assert.equal((await db.withActor(actor,tx=>tx.query('SELECT id FROM public.workbench_library WHERE id=$1',[id]))).rowCount,0);
      await assert.rejects(library.workbenchLibraryAction(actor,'withdraw',{id,confirmed:true}),{status:404});
    }
    await assert.rejects(db.withActor(owner,tx=>library.linkedLibrary(tx,[result])),{status:409});
    const revisedId=randomUUID();await library.workbenchLibraryAction(owner,'save',{...body,id:revisedId,previousVersion:1,content:{...body.content,body:'Separately revised appraisal'}});
    const versions=(await read()).items;assert.equal(versions.length,2);assert.equal(versions.find(v=>v.id===id)!.content.body,body.content.body);assert.equal(versions.find(v=>v.id===revisedId)!.version,2);
    await library.workbenchLibraryAction(owner,'withdraw',{id:revisedId,confirmed:true});assert.equal((await read()).items.find(v=>v.id===revisedId)!.withdrawn,true);
    assert.equal((await db.withActor(owner,tx=>tx.query('SELECT notes FROM public.patient_notes WHERE id=$1',[noteId]))).rows[0].notes,quote);
  });
});
