import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Actor } from '../../db.js';
import { practiceTransaction } from './practice-work.js';
import { chart, confirmedPatientIdentity, digest, id, parse, patientIdentity, patientIdentityHash, WorkflowError, writing, type Tx } from './shared.js';
import { emptyEncounter, encounterPayload, followupText, replacementCandidate, sourceHash, type EncounterPayload } from './encounter-model.js';
import {currentEncounterPack} from './encounter-packs.js';

const scope=z.object({patientId:id,noteId:id});
const mutation={mutationId:id,patientIdentityHash:z.string().length(64),confirmed:z.literal(true)};
interface Note {id:string;patient_id:string;notes:string|null;chief_complaint:string|null;version:number;status:string;signed_at:Date|null;created_at:Date;updated_at:Date}
interface Workspace {id:string;version:number;payload:EncounterPayload}
interface Draft {id:string;kind:'letter'|'instructions';label:string;version:number;text:string;raw:Record<string,unknown>}

async function noteSource(tx:Tx,actor:Actor,patientId:string,noteId:string) {
  await chart(tx,actor,patientId);
  const note=(await tx.query<Note>('SELECT id,patient_id,notes,chief_complaint,version,status,signed_at,created_at,updated_at FROM public.patient_notes WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR SHARE',[noteId,patientId,actor.userId])).rows[0];
  if(!note)throw new WorkflowError(404,'Note not found on this active chart.');
  const addenda=(await tx.query('SELECT id,body,reason,created_at FROM public.note_addenda WHERE note_id=$1 AND physician_id=$2 ORDER BY created_at,id',[noteId,actor.userId])).rows;
  return {note,addenda,hash:sourceHash(note,addenda)};
}
async function log(tx:Tx,actor:Actor,patientId:string,noteId:string,operation:string) {
  await tx.query("INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values) VALUES($1,$1,'update','encounter_workspaces',$2,$3,$4::jsonb)",[actor.userId,noteId,patientId,JSON.stringify({operation})]);
}
async function replay(tx:Tx,actor:Actor,mutationId:string,hash:string) {
  const row=(await tx.query('SELECT request_hash,response FROM public.encounter_work_events WHERE id=$1 AND physician_id=$2',[mutationId,actor.userId])).rows[0];
  if(row&&row.request_hash!==hash)throw new WorkflowError(409,'Retry identity names different content.');
  return row?.response;
}
async function event(tx:Tx,actor:Actor,body:{patientId:string;noteId:string;mutationId:string},operation:string,hash:string,response:unknown,snapshot:unknown) {
  await writing(tx);
  await tx.query('INSERT INTO public.encounter_work_events(id,note_id,patient_id,physician_id,operation,request_hash,response,snapshot) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)',[body.mutationId,body.noteId,body.patientId,actor.userId,operation,hash,JSON.stringify(response),JSON.stringify(snapshot)]);
  await log(tx,actor,body.patientId,body.noteId,operation);
}
async function priorSource(tx:Tx,actor:Actor,patientId:string,current:Note,payload:EncounterPayload) {
  if(!payload.followup.priorId)return null;
  if(payload.followup.priorId===current.id)throw new WorkflowError(400,'Choose an earlier signed note.');
  const prior=await noteSource(tx,actor,patientId,payload.followup.priorId);
  if(!(prior.note.signed_at||prior.note.status==='approved')||prior.note.created_at>current.created_at)throw new WorkflowError(409,'Choose an earlier signed note on this chart.');
  if(prior.hash!==payload.followup.priorHash)throw new WorkflowError(409,'The prior note or its addenda changed. Reopen it and review the follow-up.');
  return prior;
}
async function activeDrafts(tx:Tx,actor:Actor,patientId:string,noteId:string):Promise<Draft[]> {
  const letters=(await tx.query("SELECT * FROM public.chart_letter_drafts WHERE patient_id=$1 AND physician_id=$2 AND source_note_id=$3 AND state='active' ORDER BY id LIMIT 101",[patientId,actor.userId,noteId])).rows;
  const instructions=(await tx.query("SELECT * FROM public.patient_instruction_drafts WHERE patient_id=$1 AND physician_id=$2 AND note_id=$3 AND state='active' ORDER BY id LIMIT 101",[patientId,actor.userId,noteId])).rows;
  if(letters.length+instructions.length>100)throw new WorkflowError(413,'More than 100 linked drafts. Review them in the individual editors; this correction preview is unavailable.');
  return [...letters.map(r=>({id:r.id,kind:'letter' as const,label:r.kind==='work_note'?'Work or school note':'Referral letter',version:r.version,text:String(r.text??''),raw:r})),
    ...instructions.map(r=>({id:r.id,kind:'instructions' as const,label:'Patient instruction source draft',version:r.version,text:String(r.source_text??''),raw:r}))];
}
async function correctionPreview(tx:Tx,actor:Actor,body:{patientId:string;noteId:string;find:string;replacement:string}) {
  const source=await noteSource(tx,actor,body.patientId,body.noteId);
  if(![source.note.notes??'',...source.addenda.map(a=>String(a.body))].some(t=>t.includes(body.replacement)))throw new WorkflowError(422,'Corrected wording must already appear in the saved note or a saved addendum. Save the source correction first.');
  const drafts=await activeDrafts(tx,actor,body.patientId,body.noteId);
  const candidates=drafts.map(d=>{
    const candidate=replacementCandidate(d.text,body.find,body.replacement);
    // Structured form values drive regeneration: never leave them inconsistent with the text.
    const structured=d.kind==='letter'&&JSON.stringify(d.raw.fields??{}).includes(body.find);
    const bounded=candidate.after.length<=(d.kind==='instructions'?30000:100000);
    const eligible=candidate.eligible&&!structured&&bounded;
    const reason=structured?'Matching structured form fields: review in the letter editor':!bounded?'Corrected draft exceeds the editor limit':candidate.reason;
    const hash=digest({source:source.hash,raw:d.raw,find:body.find,replacement:body.replacement});
    return {id:d.id,kind:d.kind,label:d.label,version:d.version,...candidate,eligible,reason,hash};
  });
  await log(tx,actor,body.patientId,body.noteId,'correction_preview');
  return {source,candidates,drafts};
}

export async function encounterWorkAction(actor:Actor,action:string,raw:unknown):Promise<unknown> {
  if(action==='review-queue') {
    const body=parse(z.object({cursor:id.optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const items=(await tx.query(`SELECT n.id,n.patient_id,n.patient_name,n.chief_complaint,n.created_at,n.version FROM public.patient_notes n
        JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=$1 AND p.archived_at IS NULL
        WHERE n.physician_id=$1 AND n.signed_at IS NULL AND n.status IN ('draft','soap_pending','transcript_pending')
        AND ($2::uuid IS NULL OR n.id>$2) ORDER BY n.id LIMIT 31`,[actor.userId,body.cursor??null])).rows;
      return {items:items.slice(0,30),nextCursor:items.length>30?items[29]!.id:null};
    });
  }
  if(action==='read'||action==='prior-list'||action==='prior-read'||action==='board') {
    const body=parse(scope.extend({priorId:id.optional(),cursor:id.optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const source=await noteSource(tx,actor,body.patientId,body.noteId);
      if(action==='prior-list'){
        const items=(await tx.query(`SELECT id,chief_complaint,created_at FROM public.patient_notes WHERE patient_id=$1 AND physician_id=$2 AND id<>$3
          AND (signed_at IS NOT NULL OR status='approved') AND created_at<=$4 AND ($5::uuid IS NULL OR id>$5) ORDER BY id LIMIT 21`,[body.patientId,actor.userId,body.noteId,source.note.created_at,body.cursor??null])).rows;
        return {items:items.slice(0,20),nextCursor:items.length>20?items[19]!.id:null};
      }
      if(action==='prior-read'){
        if(!body.priorId||body.priorId===body.noteId)throw new WorkflowError(400,'Choose an earlier signed note.');
        const prior=await noteSource(tx,actor,body.patientId,body.priorId);
        if(!(prior.note.signed_at||prior.note.status==='approved')||prior.note.created_at>source.note.created_at)throw new WorkflowError(409,'Choose an earlier signed note.');
        await log(tx,actor,body.patientId,body.noteId,'prior_record_opened');return prior;
      }
      const workspace=(await tx.query<Workspace>('SELECT id,version,payload FROM public.encounter_workspaces WHERE id=$1 AND patient_id=$2 AND physician_id=$3',[body.noteId,body.patientId,actor.userId])).rows[0]??{id:body.noteId,version:0,payload:emptyEncounter()};
      if(action==='read'){
        const identity=await patientIdentity(tx,actor,body.patientId);
        await log(tx,actor,body.patientId,body.noteId,'opened');
        return {source,workspace,identity,patientIdentityHash:patientIdentityHash(identity)};
      }
      const drafts=await activeDrafts(tx,actor,body.patientId,body.noteId);
      const reviews=(await tx.query('SELECT * FROM public.encounter_draft_reviews WHERE note_id=$1 AND patient_id=$2 AND physician_id=$3',[body.noteId,body.patientId,actor.userId])).rows;
      const letters=(await tx.query(`SELECT l.id,l.kind,l.title,r.sent_at,r.report_received_at,r.acknowledged_at,r.provider_confirmed_at,r.recipient_confirmed_at
        FROM public.chart_letters l LEFT JOIN LATERAL(SELECT sent_at,report_received_at,acknowledged_at,provider_confirmed_at,recipient_confirmed_at
          FROM public.referrals WHERE chart_letter_id=l.id AND physician_id=$1 AND patient_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1) r ON true
        WHERE l.physician_id=$1 AND l.patient_id=$2 AND l.source_note_id=$3 AND l.kind IN ('referral_letter','work_note') ORDER BY l.created_at DESC,l.id LIMIT 101`,[actor.userId,body.patientId,body.noteId])).rows;
      const instructions=(await tx.query(`SELECT i.id,i.title,i.status,i.released_to_patient,
        EXISTS(SELECT 1 FROM public.patient_instruction_reviews r WHERE r.instruction_id=i.id AND r.physician_id=i.physician_id AND r.action='reviewed' AND r.content_hash=public.instruction_content_hash(i)) AS reviewed
        FROM public.patient_instructions i WHERE i.physician_id=$1 AND i.patient_id=$2 AND i.note_id=$3 ORDER BY i.created_at DESC,i.id LIMIT 101`,[actor.userId,body.patientId,body.noteId])).rows;
      const packets=(await tx.query('SELECT id,status,download_count,last_downloaded_at FROM public.visit_packets WHERE physician_id=$1 AND patient_id=$2 AND note_id=$3 ORDER BY created_at DESC,id LIMIT 101',[actor.userId,body.patientId,body.noteId])).rows;
      // Both routes for creating a visit task belong on the same board. An
      // agenda-only join silently omitted the note's reviewed follow-up tasks.
      const tasks=(await tx.query(`SELECT t.id,t.title,t.status,t.due_date,
        CASE WHEN t.source_note_id=$3 THEN t.source_note_version IS DISTINCT FROM $4::integer ELSE false END AS source_changed
        FROM public.tasks t WHERE t.physician_id=$1 AND t.patient_id=$2 AND
        (t.source_note_id=$3 OR EXISTS(SELECT 1 FROM public.encounter_work_events e
          WHERE e.physician_id=$1 AND e.patient_id=$2 AND e.note_id=$3 AND e.operation='agenda_task_created' AND e.response->>'taskId'=t.id::text))
        ORDER BY t.id LIMIT 101`,[actor.userId,body.patientId,body.noteId,source.note.version])).rows;
      const handoff=(await tx.query(`SELECT h.status,h.destination,h.method,h.failure_code,h.confirmed_at,h.attempted_at,
        COALESCE((h.document_hash IS NOT NULL AND h.document_hash=n.content_hash AND h.confirmed_at IS NOT NULL AND
          NOT EXISTS(SELECT 1 FROM public.note_addenda a WHERE a.note_id=n.id AND a.physician_id=$1 AND a.created_at>h.confirmed_at)),false) AS matches_current
        FROM public.emr_handoffs h JOIN public.patient_notes n ON n.id=h.note_id AND n.physician_id=h.physician_id
        WHERE h.physician_id=$1 AND h.patient_id=$2 AND h.note_id=$3`,[actor.userId,body.patientId,body.noteId])).rows[0]??null;
      const clock=(await tx.query('SELECT now() AS checked_at,public.clinic_today()::text AS today')).rows[0];
      await log(tx,actor,body.patientId,body.noteId,'completion_board_opened');
      return {noteId:body.noteId,patientId:body.patientId,noteVersion:source.note.version,checkedAt:clock.checked_at,today:clock.today,
        handoff,liveEmr:false,signed:Boolean(source.note.signed_at||source.note.status==='approved'),agenda:workspace.payload.agenda,
        drafts:drafts.map(d=>{const r=reviews.find(r=>r.id===d.id&&r.kind===d.kind);return {id:d.id,kind:d.kind,label:d.label,
          review:r?(r.source_hash===source.hash&&r.draft_hash===digest(d.raw)?'current':'changed'):'not_checked',letterKind:d.raw.kind??null};}),
        letters:letters.slice(0,100),instructions:instructions.slice(0,100),packets:packets.slice(0,100),tasks:tasks.slice(0,100),limited:[letters,instructions,packets,tasks].some(r=>r.length>100)};
    }, {repeatableRead:true});
  }
  if(action==='save'||action==='insert-followup'||action==='insert-pack') {
    const body=parse(scope.extend({...mutation,version:z.number().int().nonnegative(),sourceHash:z.string().length(64),payload:encounterPayload}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const source=await noteSource(tx,actor,body.patientId,body.noteId);await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`encounter:${body.noteId}`]);
      const hash=digest({action,body}),oldReply=await replay(tx,actor,body.mutationId,hash);if(oldReply&&action==='save')return oldReply;
      if(source.hash!==body.sourceHash)throw new WorkflowError(409,'Current note changed. Save your work separately, reload and review.');
      const old=(await tx.query<Workspace>('SELECT id,version,payload FROM public.encounter_workspaces WHERE id=$1 AND physician_id=$2 FOR UPDATE',[body.noteId,actor.userId])).rows[0];
      if((old?.version??0)!==body.version)throw new WorkflowError(409,'Encounter preparation changed. Reload before saving.');
      const prior=await priorSource(tx,actor,body.patientId,source.note,body.payload);
      if(body.payload.followup.priorId===null&&body.payload.followup.priorHash!==null)throw new WorkflowError(400,'Invalid prior reference.');
      if(body.payload.agenda.some(a=>a.state!=='open'&&!a.outcome.trim()))throw new WorkflowError(400,'Record an outcome or reason for each discussed, deferred or follow-up concern.');
      const pack=body.payload.pack?await currentEncounterPack(tx,actor,body.payload.pack.id,body.payload.pack.version):null;
      if(action!=='save'&&digest(body.payload)!==digest(old?.payload))throw new WorkflowError(409,'Save the exact preparation before inserting it.');
      if(action==='insert-pack'){
        if(source.note.signed_at||source.note.status==='approved'||!pack)throw new WorkflowError(409,'An unsigned destination and current clinic pack are required.');
        const response={text:(pack.content.noteSections??[]).map((heading:string)=>`${heading}:\n`).join('\n')};
        if(!response.text.trim())throw new WorkflowError(400,'This pack has no note headings.');
        if(!oldReply)await event(tx,actor,body,'pack_preview',hash,response,{pack:body.payload.pack,sourceHash:source.hash});
        return response;
      }
      if(action==='insert-followup'){
        if(source.note.signed_at||source.note.status==='approved'||!prior)throw new WorkflowError(409,'An unsigned destination and a current prior signed note are required.');
        const response={text:followupText(body.payload,prior.note.created_at.toISOString().slice(0,10))};
        if(!oldReply)await event(tx,actor,body,'followup_preview',hash,response,{payload:body.payload,sourceHash:source.hash});return response;
      }
      await writing(tx);
      await tx.query(`INSERT INTO public.encounter_workspaces(id,patient_id,physician_id,payload) VALUES($1,$2,$3,$4::jsonb)
        ON CONFLICT(id) DO UPDATE SET payload=$4::jsonb,version=encounter_workspaces.version+1,updated_at=now()`,[body.noteId,body.patientId,actor.userId,JSON.stringify(body.payload)]);
      const response={version:body.version+1};await event(tx,actor,body,'saved',hash,response,{payload:body.payload,sourceHash:source.hash});return response;
    });
  }
  if(action==='agenda-task'){
    const body=parse(scope.extend({...mutation,version:z.number().int().positive(),agendaId:id,dueOn:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),title:z.string().trim().min(1).max(180),description:z.string().trim().min(1).max(3000)}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      await noteSource(tx,actor,body.patientId,body.noteId);await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`encounter:${body.noteId}`]);
      const hash=digest({action,body}),old=await replay(tx,actor,body.mutationId,hash);if(old)return old;
      const workspace=(await tx.query<Workspace>('SELECT id,version,payload FROM public.encounter_workspaces WHERE id=$1 AND physician_id=$2',[body.noteId,actor.userId])).rows[0];
      const item=workspace?.payload.agenda.find(a=>a.id===body.agendaId);
      if(!workspace||workspace.version!==body.version||!item||!['deferred','follow-up'].includes(item.state))throw new WorkflowError(409,'Save and review this pending concern first.');
      const existing=(await tx.query(`SELECT t.id FROM public.encounter_work_events e JOIN public.tasks t ON t.id=(e.response->>'taskId')::uuid AND t.physician_id=$1 AND t.patient_id=$2
        WHERE e.physician_id=$1 AND e.note_id=$3 AND e.operation='agenda_task_created' AND e.snapshot->>'agendaId'=$4 LIMIT 1`,[actor.userId,body.patientId,body.noteId,body.agendaId])).rows[0];
      if(existing)return {taskId:existing.id,existing:true};
      const day=(await tx.query('SELECT public.clinic_today()::text AS today')).rows[0].today;
      if(!Number.isFinite(Date.parse(body.dueOn))||new Date(body.dueOn).toISOString().slice(0,10)!==body.dueOn||body.dueOn<day)throw new WorkflowError(400,'Choose today or a future valid clinic date.');
      const patient=await patientIdentity(tx,actor,body.patientId),taskId=randomUUID();
      await tx.query(`INSERT INTO public.tasks(id,physician_id,patient_id,patient_name,title,description,priority,task_type,due_date,status)
        VALUES($1,$2,$3,$4,$5,$6,'medium','follow-up',$7,'pending')`,[taskId,actor.userId,body.patientId,`${patient.first_name} ${patient.last_name}`,body.title,body.description,body.dueOn]);
      const response={taskId,existing:false};await event(tx,actor,body,'agenda_task_created',hash,response,{agendaId:body.agendaId,taskId,version:body.version});return response;
    });
  }
  if(action==='correction-preview'||action==='correction-apply') {
    const base=scope.extend({find:z.string().min(3).max(2000),replacement:z.string().trim().min(3).max(2000)});
    const applySchema=base.extend({...mutation,id,kind:z.enum(['letter','instructions']),candidateHash:z.string().length(64),reason:z.string().trim().min(5).max(1000)}).strict();
    const input=action==='correction-preview'?{mode:'preview' as const,body:parse(base.strict(),raw)}:{mode:'apply' as const,body:parse(applySchema,raw)};
    return practiceTransaction(actor,async tx=>{
      const body=input.body;
      await chart(tx,actor,body.patientId);
      if(input.mode==='apply'){
        const body=input.body;
        await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`encounter:${body.noteId}`]);
        const old=await replay(tx,actor,body.mutationId,digest({action,body}));if(old)return old;
        if(body.kind==='letter')await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`letter-draft:${body.id}`]);
        else await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`instruction-draft:${actor.userId}:${body.patientId}:${body.noteId}`]);
      }
      const preview=await correctionPreview(tx,actor,body);
      if(input.mode==='preview')return {source:preview.source,candidates:preview.candidates};
      return applyCorrection(tx,actor,input.body,preview,action);
    });
  }
  throw new WorkflowError(400,'Unknown encounter workflow.');
}

async function applyCorrection(tx:Tx,actor:Actor,body:{patientId:string;noteId:string;mutationId:string;id:string;kind:'letter'|'instructions';candidateHash:string;reason:string},preview:Awaited<ReturnType<typeof correctionPreview>>,action:string){
      const candidate=preview.candidates.find(c=>c.id===body.id&&c.kind===body.kind),draft=preview.drafts.find(d=>d.id===body.id&&d.kind===body.kind);
      if(!candidate?.eligible||!draft||candidate.hash!==body.candidateHash)throw new WorkflowError(409,'Draft or source changed, or needs individual review. Preview again.');
      let updated:Record<string,unknown>;
      if(body.kind==='letter'){
        updated=(await tx.query(`UPDATE public.chart_letter_drafts SET text=$4,version=version+1,mutation_id=$5,payload_hash=$6,apply_signature=false,updated_at=now()
          WHERE id=$1 AND physician_id=$2 AND patient_id=$3 AND state='active' AND version=$7 RETURNING *`,[body.id,actor.userId,body.patientId,candidate.after,randomUUID(),digest(candidate.after),candidate.version])).rows[0];
      }else{
        updated=(await tx.query(`UPDATE public.patient_instruction_drafts SET source_text=$4,version=version+1,mutation_id=$5,payload_hash=$6,request_key=$7,submitted_instruction_id=NULL,updated_at=now()
          WHERE id=$1 AND physician_id=$2 AND patient_id=$3 AND state='active' AND version=$8 RETURNING *`,[body.id,actor.userId,body.patientId,candidate.after,randomUUID(),digest(candidate.after),randomUUID(),candidate.version])).rows[0];
      }
      if(!updated)throw new WorkflowError(409,'Draft changed. Preview again.');
      await writing(tx);
      await tx.query(`INSERT INTO public.encounter_draft_reviews(id,note_id,patient_id,physician_id,kind,source_hash,draft_hash) VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(id) DO UPDATE SET source_hash=$6,draft_hash=$7,updated_at=now()`,[body.id,body.noteId,body.patientId,actor.userId,body.kind,preview.source.hash,digest(updated)]);
      const response={id:body.id,version:Number(updated.version)};
      await event(tx,actor,body,'draft_corrected',digest({action,body}),response,{kind:body.kind,draftId:body.id,before:candidate.before,after:candidate.after,reason:body.reason,sourceHash:preview.source.hash});return response;
}
