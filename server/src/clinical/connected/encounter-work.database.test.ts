import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {emptyEncounter,type EncounterPayload} from './encounter-model.js';
describe('encounter follow-through — restricted database',{skip:!process.env.DATABASE_URL},()=>{
  let db:typeof import('../../db.js'),work:typeof import('./encounter-work.js'),letters:typeof import('../../letters/drafts.js'),instructions:typeof import('../../instructions/drafts.js');
  const actor={userId:randomUUID(),email:`${randomUUID()}@test.local`},other={userId:randomUUID(),email:`${randomUUID()}@test.local`};
  const patientId=randomUUID(),otherPatient=randomUUID(),noteId=randomUUID(),priorId=randomUUID(),draftId=randomUUID(),structuredId=randomUUID(),repeatedId=randomUUID(),agendaId=randomUUID();
  const scope={patientId,noteId};let identity:string,version=0;const payload:EncounterPayload=emptyEncounter();
  type Source={hash:string;note:{notes:string};addenda:unknown[]};
  type Read={source:Source;patientIdentityHash:string;workspace:{version:number;payload:EncounterPayload}};
  const call=(action:string,body:unknown,who=actor)=>work.encounterWorkAction(who,action,body);
  const read=()=>call('read',scope) as Promise<Read>;
  const saveBody=async()=>({...scope,version,payload,sourceHash:(await read()).source.hash,mutationId:randomUUID(),patientIdentityHash:identity,confirmed:true});
  before(async()=>{
    db=await import('../../db.js');work=await import('./encounter-work.js');letters=await import('../../letters/drafts.js');instructions=await import('../../instructions/drafts.js');
    await db.withoutActor(async tx=>{
      for(const who of [actor,other])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[who.userId,who.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$3,'Synthetic','Encounter','1980-01-01'),($2,$3,'Synthetic','Other','1981-01-01')",[patientId,otherPatient,actor.userId]);
      await tx.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,chief_complaint,notes,status,created_at) VALUES($1,$2,$3,'Synthetic Encounter','Current','Corrected wording is in this source.','soap_pending','2026-10-25')",[noteId,actor.userId,patientId]);
      await tx.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,chief_complaint,notes,status,signed_at,signed_by,created_at) VALUES($1,$2,$3,'Synthetic Encounter','Prior','Historical examination and prior plan.','approved','2026-10-01',$2,'2026-10-01')",[priorId,actor.userId,patientId]);
    });
    identity=(await read()).patientIdentityHash;
    for(const [id,text,fields] of [[draftId,'Letter with original wording.',{}],[structuredId,'Letter with original wording.',{form:{reason:'original wording'}}],[repeatedId,'original wording and original wording',{}]] as const){
      await letters.letterDraftAction(actor,'draft-save',{id,patientId,sourceNoteId:noteId,kind:'referral_letter',expectedVersion:0,mutationId:randomUUID(),text,title:'Synthetic letter',fields,applySignature:true});
    }
    await instructions.instructionDraft(actor,'draft-save',{patientId,noteId,expectedVersion:0,mutationId:randomUUID(),sourceText:'Instructions with original wording.',targetLanguage:'fr'});
  });
  after(async()=>{await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1',[actor.userId]);await tx.query('DELETE FROM public.patients WHERE physician_id=$1',[actor.userId]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[actor.userId,other.userId]]);});await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();});
  it('uses a restricted role and rejects cross-doctor or wrong-chart reads',async()=>{
    const role=(await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
    await assert.rejects(call('read',scope,other),{status:404});await assert.rejects(call('read',{...scope,patientId:otherPatient}),{status:404});
    const queue=await call('review-queue',{}) as {items:{id:string}[]};assert.ok(queue.items.some(n=>n.id===noteId));assert.ok(!queue.items.some(n=>n.id===priorId));
  });
  it('persists explicit agenda decisions with retry identity, optimistic version and no generic writes',async()=>{
    payload.agenda=[{id:agendaId,label:'Follow-up concern',state:'follow-up',outcome:'Clinician entered next step'}];
    const request=await saveBody();const result=await call('save',request) as {version:number};version=result.version;
    assert.deepEqual(await call('save',request),result);await assert.rejects(call('save',{...request,payload:emptyEncounter()}),{status:409});
    await assert.rejects(call('save',{...await saveBody(),version:0}),{status:409});
    await assert.rejects(db.withActor(actor,tx=>tx.query("UPDATE public.encounter_workspaces SET payload='{}' WHERE id=$1",[noteId])));
    assert.equal((await db.withActor(other,tx=>tx.query('SELECT id FROM public.encounter_workspaces WHERE id=$1',[noteId]))).rowCount,0);
  });
  it('requires an earlier signed same-chart reference and keeps its exam out of today’s insertion',async()=>{
    await assert.rejects(call('prior-read',{...scope,priorId:noteId}),{status:400});
    const prior=await call('prior-read',{...scope,priorId}) as Source;
    payload.followup={priorId,priorHash:prior.hash,since:'Patient report',findings:'Today’s new findings',next:'Agreed next step'};
    version=(await call('save',await saveBody()) as {version:number}).version;
    const inserted=await call('insert-followup',await saveBody()) as {text:string};assert.match(inserted.text,/Today’s new findings/);assert.ok(!inserted.text.includes('Historical examination'));
    assert.equal((await read()).source.note.notes,'Corrected wording is in this source.');
    await assert.rejects(call('save',{...await saveBody(),payload:{...payload,followup:{...payload.followup,priorHash:'0'.repeat(64)}}}),{status:409});
  });
  it('creates one pending task per concern and does not complete the agenda',async()=>{
    const body={...scope,version,agendaId,title:'Synthetic follow-up',description:'Explicit clinician instructions',dueOn:'2099-01-01',mutationId:randomUUID(),patientIdentityHash:identity,confirmed:true};
    const result=await call('agenda-task',body) as {taskId:string};assert.deepEqual(await call('agenda-task',body),result);
    const again=await call('agenda-task',{...body,mutationId:randomUUID()}) as {taskId:string;existing:boolean};assert.equal(again.taskId,result.taskId);assert.equal(again.existing,true);
    assert.equal((await read()).workspace.payload.agenda[0]!.state,'follow-up');
    const board=await call('board',scope) as {tasks:Array<{id:string;status:string}>};assert.equal(board.tasks.find(t=>t.id===result.taskId)?.status,'pending');
  });
  it('includes note-derived tasks in the same identity-bound completion snapshot',async()=>{
    const taskId=randomUUID(),alienTask=randomUUID();
    await db.withoutActor(async tx=>{
      await tx.query("INSERT INTO public.tasks(id,physician_id,patient_id,title,source_note_id,source_note_version,status) VALUES($1,$2,$3,'Synthetic note follow-up',$4,0,'pending'),($5,$2,$6,'Different chart',$4,0,'pending')",[taskId,actor.userId,patientId,noteId,alienTask,otherPatient]);
    });
    const board=await call('board',scope) as {noteId:string;patientId:string;noteVersion:number;checkedAt:Date;today:string;liveEmr:boolean;handoff:unknown;tasks:Array<{id:string;source_changed:boolean}>};
    assert.equal(board.noteId,noteId);assert.equal(board.patientId,patientId);assert.equal(board.liveEmr,false);assert.equal(board.handoff,null);
    assert.ok(board.tasks.find(t=>t.id===taskId)?.source_changed);assert.ok(!board.tasks.some(t=>t.id===alienTask));assert.match(board.today,/^\d{4}-\d{2}-\d{2}$/);
  });
  it('distinguishes a current manual filing from a confirmation preceding an addendum',async()=>{
    const filedNote=randomUUID(),filedScope={patientId,noteId:filedNote};
    await db.withActor(actor,async tx=>{
      await tx.query("INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,chief_complaint,notes,status) VALUES($1,$2,$3,'Synthetic','Filing check','Fictional note.','soap_pending')",[filedNote,actor.userId,patientId]);
      await tx.query("UPDATE public.patient_notes SET status='approved' WHERE id=$1",[filedNote]);
    });
    const snapshot=()=>call('board',filedScope) as Promise<{liveEmr:boolean;handoff:{status:string;matches_current:boolean}}>;
    assert.equal((await snapshot()).handoff.matches_current,false);
    const confirm=()=>db.withActor(actor,async tx=>{
      await tx.query('SELECT public.record_emr_export_attempt($1,$2,$3,$4,$5)',[filedNote,'PS Suite','manual',null,null]);
      await tx.query('SELECT public.confirm_emr_export($1,$2,$3,$4)',[filedNote,'PS Suite','manual',null]);
    });
    await confirm();const filed=await snapshot();assert.equal(filed.liveEmr,false);assert.equal(filed.handoff.status,'export_confirmed');assert.equal(filed.handoff.matches_current,true);
    await db.withActor(actor,tx=>tx.query('SELECT public.add_note_addendum($1,$2,$3)',[filedNote,'Synthetic clarification.','Synthetic correction']));
    assert.equal((await snapshot()).handoff.matches_current,false);
    await confirm();assert.equal((await snapshot()).handoff.matches_current,true);
  });
  it('requires real clinic attestation and revalidates specialty pack versions before inserting headings',async()=>{
    const {practiceConfigAction}=await import('./practice-config.js');const packId=randomUUID();
    const content={status:'draft',specialty:'Synthetic',instructions:'Synthetic clinic preparation only',questions:[{key:'question',label:'Synthetic question'}],sourceUrl:'https://example.org/synthetic',revision:'test-only',reviewBy:'2099-01-01',clinicianAttested:false,noteSections:['Today’s clinician findings','Clinician plan'],letterChecklist:['Check destination'],formTemplateIds:[],clinicApprovalReference:''};
    const base={id:packId,kind:'specialty',name:'Synthetic pack',version:0,mutationId:randomUUID(),content,confirmed:true};
    await practiceConfigAction(actor,'save',base);
    await assert.rejects(practiceConfigAction(actor,'encounter-pack',{id:packId,version:1}),{status:409});
    const approved={...content,status:'validated',clinicianAttested:true,clinicApprovalReference:'Synthetic test approval'};
    await practiceConfigAction(actor,'save',{...base,version:1,mutationId:randomUUID(),content:approved});
    await assert.rejects(practiceConfigAction(actor,'save',{...base,version:2,mutationId:randomUUID(),content:{...approved,formTemplateIds:[randomUUID()]}}),{status:409});
    const adopt = (version: number) => practiceConfigAction(actor, 'adopt-note-template', {id:packId,version});
    await assert.rejects(adopt(1), {status:409});
    await Promise.all([adopt(2),adopt(2)]);
    const copies = await db.withActor(actor, tx => tx.query('SELECT id,sections FROM public.note_templates WHERE physician_id=$1 AND name=$2', [actor.userId,'Synthetic pack (v2)']));
    assert.equal(copies.rowCount,1);
    assert.deepEqual(copies.rows[0].sections, content.noteSections.map(heading=>({heading})));
    await db.withActor(actor, tx => tx.query('DELETE FROM public.note_templates WHERE id=$1',[copies.rows[0].id]));
    payload.pack={id:packId,version:2};version=(await call('save',await saveBody()) as {version:number}).version;
    const request=await saveBody();const result=await call('insert-pack',request) as {text:string};assert.match(result.text,/Today’s clinician findings:/);assert.ok(!result.text.includes('Historical examination'));
    await assert.rejects(call('insert-pack',{...request,mutationId:randomUUID(),payload:{...payload,agenda:[]}}),{status:409});
    await practiceConfigAction(actor,'save',{...base,version:2,mutationId:randomUUID(),content:{...approved,status:'retired'}});
    await assert.rejects(adopt(2), {status:409});
    // Even an identical preview retry must not replay a now-retired pack.
    await assert.rejects(call('insert-pack',request),{status:409});
    payload.pack=null;version=(await call('save',await saveBody()) as {version:number}).version;
  });
  const correction={...scope,find:'original wording',replacement:'Corrected wording'};
  type Candidate={id:string;kind:'letter'|'instructions';eligible:boolean;hash:string;before:string;after:string};
  const preview=()=>call('correction-preview',correction) as Promise<{candidates:Candidate[]}>;
  const apply=(c:Candidate)=>({...correction,id:c.id,kind:c.kind,candidateHash:c.hash,reason:'Source wording corrected',mutationId:randomUUID(),patientIdentityHash:identity,confirmed:true});
  it('proposes literal changes only and refuses repeated matches, structured fields and unsupported source wording',async()=>{
    const rows=(await preview()).candidates;assert.equal(rows.find(r=>r.id===draftId)!.eligible,true);assert.equal(rows.find(r=>r.id===repeatedId)!.eligible,false);assert.equal(rows.find(r=>r.id===structuredId)!.eligible,false);
    await assert.rejects(call('correction-preview',{...correction,replacement:'Invented correction'}),{status:422});
    await assert.rejects(call('correction-apply',apply(rows.find(r=>r.id===structuredId)!)),{status:409});
  });
  it('updates one unsigned letter, clears its signature selection and retains immutable correction history',async()=>{
    const c=(await preview()).candidates.find(c=>c.id===draftId)!,body=apply(c),result=await call('correction-apply',body);
    assert.deepEqual(await call('correction-apply',body),result);
    const row=(await db.withActor(actor,tx=>tx.query('SELECT * FROM public.chart_letter_drafts WHERE id=$1',[draftId]))).rows[0];assert.equal(row.text,'Letter with Corrected wording.');assert.equal(row.apply_signature,false);assert.equal(row.version,2);
    await assert.rejects(call('correction-apply',{...body,mutationId:randomUUID()}),{status:409});
    assert.equal((await read()).source.note.notes,'Corrected wording is in this source.');
  });
  it('changes only the editable instruction source draft, not an existing translation',async()=>{
    const c=(await preview()).candidates.find(c=>c.kind==='instructions')!;
    const instructionId=randomUUID();await db.withoutActor(tx=>tx.query("INSERT INTO public.patient_instructions(id,patient_id,note_id,physician_id,title,source_text,language,translated_text,status) VALUES($1,$2,$3,$4,'Synthetic instructions','original wording','fr','Synthetic existing translation','translated')",[instructionId,patientId,noteId,actor.userId]));
    const persisted=async()=>(await db.withActor(actor,tx=>tx.query('SELECT * FROM public.patient_instructions WHERE id=$1',[instructionId]))).rows[0];const before=await persisted();
    const old=await instructions.instructionDraft(actor,'draft-load',scope);await call('correction-apply',apply(c));
    const changed=await instructions.instructionDraft(actor,'draft-load',scope);assert.equal(changed!.source_text,'Instructions with Corrected wording.');assert.notEqual(old!.request_key,changed!.request_key);assert.equal(changed!.language,'fr');
    assert.deepEqual(await persisted(),before);
  });
  it('fails closed on stale source or draft and reports the exact encounter scope',async()=>{
    const c=(await preview()).candidates.find(c=>c.id===repeatedId)!;
    await db.withActor(actor,tx=>tx.query("UPDATE public.patient_notes SET notes=notes||' Changed.' WHERE id=$1",[noteId]));
    await assert.rejects(call('correction-apply',apply(c)),{status:409});
    const board=await call('board',scope) as {drafts:{id:string;review:string}[];signed:boolean};assert.equal(board.signed,false);assert.equal(board.drafts.find(d=>d.id===draftId)!.review,'changed');
    await assert.rejects(call('board',scope,other),{status:404});
  });
  it('exports ancillary history without operational replay fields',async()=>{
    const {collectPatientExport}=await import('../patient-export-data.js');const result=await db.withActor(actor,tx=>collectPatientExport(tx,actor.userId,patientId));
    const rows=(result as unknown as {encounter_work_events:Array<Record<string,unknown>>}).encounter_work_events;assert.ok(rows.length>0);assert.ok(rows.every(r=>!('request_hash' in r)&&!('response' in r)));
  });
  it('hides ancillary history after a note moves to a different chart',async()=>{
    await db.withActor(actor,tx=>tx.query('UPDATE public.patient_notes SET patient_id=$2 WHERE id=$1',[noteId,otherPatient]));
    await assert.rejects(call('read',scope),{status:404});
    const moved=await call('read',{noteId,patientId:otherPatient}) as Read;assert.equal(moved.workspace.version,0);assert.deepEqual(moved.workspace.payload.agenda,[]);
    assert.equal((await db.withActor(actor,tx=>tx.query('SELECT id FROM public.encounter_work_events WHERE note_id=$1',[noteId]))).rowCount,0);
  });
});
