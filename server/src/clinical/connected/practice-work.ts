import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { chart, confirmedPatientIdentity, digest, id, parse, patientIdentity, patientIdentityHash, WorkflowError, type Tx } from './shared.js';
import type { PdfField } from './pdf.js';
import { randomUUID } from 'node:crypto';
import {medicationUse,medicationSnapshot,medicationQuestions,validateMedicationAssignment,validateMedicationAnswers} from './medication-checkin.js';

export const workKinds = ['checkin','recall','form','referral','pharmacy'] as const;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v);
const short = z.string().trim().min(1).max(180);
export const questions = z.array(z.object({ key: z.string().min(1).max(120), label: short }).strict()).max(30).refine(v => new Set(v.map(q => q.key)).size === v.length);
const contentSchema = z.object({ instructions: z.string().trim().min(1).max(6000), questions,
  medicationUse:medicationUse.nullable().default(null),
  templateId: id.nullable().default(null), packId: id.nullable().default(null), packVersion: z.number().int().positive().nullable().default(null),
  pharmacy: z.object({ requestType: z.enum(['renewal','clarification','duplicate']), medication: short, pharmacy: short, receivedOn: day, reference: short }).strict().nullable().default(null)
}).strict();
interface Work { id:string; physician_id:string; patient_id:string; kind:typeof workKinds[number]; audience:'owner'|'staff'|'patient'; assignee_id:string|null; practice_id:string|null; title:string; patient_label:string; due_on:string; content:z.infer<typeof contentSchema>; response:{ answers:Record<string,string>; submittedBy:string; reportedBy:string; at:string }|null; disposition:Record<string,unknown>|null; state:string; version:number; request_hash:string }

/**
 * `disposition` is the clinician's own record of the work: the review outcome,
 * contact notes, why it was cancelled. It belongs to the owner alone. Shared
 * work is read by the patient, by an accepted caregiver and by assigned staff,
 * and all three were sent it — so "daughter may be withholding medication",
 * written in the outcome box, was shown to the daughter.
 */
interface WorkEvent { id:string; operation:string; version:number; created_at:Date; payload:{ response?:unknown; disposition?:unknown; state?:string } }

// Bind claims even in development's BYPASSRLS configuration. Every query below
// also invokes the same explicit predicate used by RLS, never fetch-then-filter.
export const practiceTransaction = <T>(actor:Actor, fn:(tx:Tx)=>Promise<T>, options: {repeatableRead?:boolean} = {}) => withActor(actor, async tx => {
  await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({sub:actor.userId,role:'authenticated'})]);
  await tx.query("SET LOCAL app.practice_work_write='on'");
  return fn(tx);
}, options);
const access = 'public.practice_work_access(physician_id,patient_id,assignee_id,practice_id,kind,audience)';
async function log(tx:Tx, actor:Actor, patientId:string|null, recordId:string, operation:string, version?:number) {
  await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
    VALUES($1,$1,'update','practice_work_items',$2,$3,$4::jsonb)`,[actor.userId,recordId,patientId,JSON.stringify({workflow:operation,version})]);
}
async function lockPatient(tx:Tx,patientId:string) { await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`practice-access:${patientId}`]); }
async function getWork(tx:Tx,workId:string,patientId?:string) {
  const row = (await tx.query<Work>(`SELECT * FROM public.practice_work_items WHERE id=$1 AND ${access} AND ($2::uuid IS NULL OR patient_id=$2) FOR UPDATE`,[workId,patientId??null])).rows[0];
  if(!row) throw new WorkflowError(404,'Shared work is no longer available.');
  const permitted=(await tx.query('SELECT public.practice_lock_access($1,$2,$3,$4,$5,$6) AS ok',[row.physician_id,row.patient_id,row.assignee_id,row.practice_id,row.kind,row.audience])).rows[0]?.ok;
  if(!permitted)throw new WorkflowError(404,'Shared work is no longer available.');
  return row;
}
export async function practiceWorkAction(actor:Actor,action:string,raw:unknown):Promise<unknown> {
  if(action==='medication-context'){
    const body=parse(z.object({patientId:id}).strict(),raw);
    return practiceTransaction(actor,async tx=>{const patient=await patientIdentity(tx,actor,body.patientId),snapshot=await medicationSnapshot(tx,actor,body.patientId);
      return {patient,patientIdentityHash:patientIdentityHash(patient),...snapshot,questions:medicationQuestions(snapshot.items.slice(0,12))};});
  }
  if(action==='opened') {
    const body=parse(z.object({id,confirmed:z.literal(true)}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const row=await getWork(tx,body.id);
      if(row.physician_id===actor.userId)throw new WorkflowError(400,'Clinician views are not patient acknowledgements.');
      if(['closed','cancelled'].includes(row.state))throw new WorkflowError(409,'This assignment is no longer active.');
      const direct=(await tx.query('SELECT id FROM public.patient_portal_accounts WHERE patient_id=$1 AND lower(email)=public.practice_verified_email() AND is_active',[row.patient_id])).rowCount;
      const reporter=row.audience==='staff'?'staff':direct?'patient':'caregiver';
      await tx.query('INSERT INTO public.practice_work_openings(id,work_id,physician_id,patient_id,actor_id,reporter) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(work_id,actor_id) DO NOTHING',[randomUUID(),row.id,row.physician_id,row.patient_id,actor.userId,reporter]);
      return {opened:true,reporter};
    });
  }
  if(action==='timeline') {
    const body=parse(z.object({patientId:id,before:z.object({at:z.string().datetime({offset:true}),id}).strict().optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      await chart(tx,actor,body.patientId);
      const rows=(await tx.query(`SELECT id,title,kind,state,version,content->'questions' AS questions,response,updated_at
        FROM public.practice_work_items WHERE physician_id=$1 AND patient_id=$2 AND kind IN ('checkin','recall')
        AND response IS NOT NULL AND state<>'cancelled' AND ($3::timestamptz IS NULL OR (updated_at,id)<($3::timestamptz,$4::uuid))
        ORDER BY updated_at DESC,id DESC LIMIT 21`,[actor.userId,body.patientId,body.before?.at??null,body.before?.id??null])).rows;
      await log(tx,actor,body.patientId,body.patientId,'practice_timeline_viewed');
      return {items:rows.slice(0,20),before:rows.length>20?{at:rows[19]!.updated_at.toISOString(),id:rows[19]!.id}:null};
    });
  }
  if(action==='context') {
    const body=parse(z.object({patientId:id}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const patient=await patientIdentity(tx,actor,body.patientId);
      return {patient,patientIdentityHash:patientIdentityHash(patient),members:(await tx.query('SELECT * FROM public.task_handoff_members()')).rows,
        templates:(await tx.query('SELECT id,name,fields FROM public.clinic_pdf_templates WHERE physician_id=$1 ORDER BY name,id LIMIT 101',[actor.userId])).rows,
        packs:(await tx.query("SELECT id,name,version,content FROM public.practice_work_configs WHERE physician_id=$1 AND kind='specialty' ORDER BY name,id LIMIT 101",[actor.userId])).rows};
    });
  }
  if(action==='list') {
    const body=parse(z.object({patientId:id.optional(),cursor:id.optional(),history:z.boolean().default(false),filter:z.enum(['all','unanswered','overdue','review']).default('all')}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      if(body.patientId)await chart(tx,actor,body.patientId);
      const rows=(await tx.query<Work>(`SELECT *,state NOT IN ('closed','cancelled') AND least(due_on,(disposition->>'followUpOn')::date)<public.clinic_today() AS overdue,
        (SELECT jsonb_agg(jsonb_build_object('reporter',o.reporter,'at',o.created_at) ORDER BY o.created_at) FROM public.practice_work_openings o WHERE o.work_id=practice_work_items.id AND (o.physician_id=auth.uid() OR o.actor_id=auth.uid())) AS openings
        FROM public.practice_work_items WHERE ${access}
        AND ($1::uuid IS NULL OR patient_id=$1) AND ($2::uuid IS NULL OR id>$2)
        AND ($3 OR state NOT IN ('closed','cancelled'))
        AND ($4='all' OR ($4='unanswered' AND state='open' AND kind IN ('checkin','recall')) OR ($4='overdue' AND state NOT IN ('closed','cancelled') AND least(due_on,(disposition->>'followUpOn')::date)<public.clinic_today()) OR ($4='review' AND state='submitted'))
        ORDER BY id LIMIT 31`,[body.patientId??null,body.cursor??null,body.history,body.filter])).rows;
      return {items:rows.slice(0,30).map(({request_hash: _retryHash,disposition,...row})=>{
        const isOwner=row.physician_id===actor.userId;
        return {...row,disposition:isOwner?disposition:null,isOwner};
      }),nextCursor:rows.length>30?rows[29]!.id:null};
    });
  }
  if(action==='history') {
    const body=parse(z.object({id,before:z.number().int().positive().optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const row=await getWork(tx,body.id);
      const events=(await tx.query<WorkEvent>(`SELECT id,operation,version,payload,created_at FROM public.practice_work_events
        WHERE work_id=$1 AND ($2::integer IS NULL OR version<$2) ORDER BY version DESC LIMIT 31`,[row.id,body.before??null])).rows;
      await log(tx,actor,row.patient_id,row.id,'practice_history_viewed');
      const isOwner=row.physician_id===actor.userId;
      return {items:events.slice(0,30).map(event=>{
        if(isOwner)return event;
        const {disposition: _clinicianOnly,...payload}=event.payload;
        return {...event,payload};
      }),before:events.length>30?events[29]!.version:null};
    });
  }
  if(action==='create') {
    const body=parse(z.object({id,patientId:id,patientIdentityHash:z.string().length(64),kind:z.enum(workKinds),title:short,dueOn:day,
      audience:z.enum(['owner','staff','patient']),assigneeId:id.nullable(),practiceId:id.nullable(),content:contentSchema,confirmed:z.literal(true)}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      await lockPatient(tx,body.patientId);
      const patient=await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
      const hash=digest(body);
      const old=(await tx.query<Work>('SELECT * FROM public.practice_work_items WHERE id=$1 AND physician_id=$2',[body.id,actor.userId])).rows[0];
      if(old){if(old.request_hash!==hash)throw new WorkflowError(409,'This retry ID names different work.');return {id:old.id,version:1,transmitted:false};}
      if(body.audience==='staff') {
        if(!['form','referral'].includes(body.kind)||!body.assigneeId||!body.practiceId)throw new WorkflowError(400,'Staff preparation requires an assigned colleague.');
        const member=(await tx.query('SELECT public.task_handoff_eligible($1,$2) AS ok',[body.practiceId,body.assigneeId])).rows[0]?.ok;
        if(!member)throw new WorkflowError(409,'The colleague is no longer an eligible practice member.');
      } else if(body.assigneeId||body.practiceId)throw new WorkflowError(400,'Unexpected assignment.');
      if(body.audience==='patient'&&!['checkin','recall'].includes(body.kind))throw new WorkflowError(400,'Only reviewed check-ins and recalls can be shared with patients.');
      if(['checkin','recall'].includes(body.kind)&&!body.content.questions.length)throw new WorkflowError(400,'Add at least one question.');
      if(body.content.medicationUse){
        if(body.kind!=='checkin'||body.audience!=='patient'||body.content.templateId||body.content.packId)throw new WorkflowError(400,'Medication-use review must be a patient check-in without a template or specialty pack.');
        validateMedicationAssignment(body.content.medicationUse,await medicationSnapshot(tx,actor,body.patientId),body.content.questions);
      }
      if((body.kind==='pharmacy')!==Boolean(body.content.pharmacy))throw new WorkflowError(400,'Pharmacy request details are required only for pharmacy work.');
      if(body.content.templateId) {
        if(body.kind!=='form')throw new WorkflowError(400,'Templates belong to form preparation only.');
        const template=(await tx.query<{fields:PdfField[]}>('SELECT fields FROM public.clinic_pdf_templates WHERE id=$1 AND physician_id=$2',[body.content.templateId,actor.userId])).rows[0];
        if(!template||!body.content.questions.length||body.content.questions.some(q=>!template.fields.some(f=>f.name===q.key&&f.answerKind==='factual'&&f.label===q.label)))throw new WorkflowError(409,'Only mapped factual fields can be assigned for staff preparation.');
      }
      if(body.kind==='form'&&!body.content.templateId)throw new WorkflowError(400,'Choose an immutable mapped PDF template.');
      if(body.content.packId) {
        const pack=(await tx.query('SELECT version,content FROM public.practice_work_configs WHERE id=$1 AND physician_id=$2 AND kind=\'specialty\' FOR SHARE',[body.content.packId,actor.userId])).rows[0];
        if(!pack||pack.version!==body.content.packVersion||pack.content.status!=='validated'||pack.content.reviewBy<new Date().toISOString().slice(0,10))throw new WorkflowError(409,'The specialty pack needs current clinician validation.');
        if(digest(pack.content.questions)!==digest(body.content.questions)||pack.content.instructions!==body.content.instructions)throw new WorkflowError(409,'The selected pack changed. Reload it before assigning.');
      } else if(body.content.packVersion)throw new WorkflowError(400,'Unexpected pack version.');
      await tx.query(`INSERT INTO public.practice_work_items(id,physician_id,patient_id,kind,audience,assignee_id,practice_id,title,patient_label,due_on,content,request_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)`,[body.id,actor.userId,body.patientId,body.kind,body.audience,body.assigneeId,body.practiceId,body.title,`${patient.first_name} ${patient.last_name}`,body.dueOn,JSON.stringify(body.content),hash]);
      await tx.query(`INSERT INTO public.practice_work_events(id,work_id,physician_id,patient_id,actor_id,operation,version,payload,request_hash)
        VALUES($1,$1,$2,$3,$2,'create',1,$4::jsonb,$5)`,[body.id,actor.userId,body.patientId,JSON.stringify({content:body.content,dueOn:body.dueOn}),hash]);
      await log(tx,actor,body.patientId,body.id,'practice_created',1);
      return {id:body.id,version:1,transmitted:false};
    });
  }
  const base={id,version:z.number().int().positive(),mutationId:id,confirmed:z.literal(true)};
  const respond=z.object({...base,answers:z.record(z.string().max(120),z.string().trim().max(3000)).refine(v=>Object.keys(v).length<=30)}).strict();
  const change=z.object({...base,medicationHash:z.string().length(64).nullable().default(null),outcome:z.string().trim().min(1).max(3000),decision:z.enum(['reviewed','clarification','appointment','declined','prepared','duplicate']).default('reviewed'),duplicateId:id.nullable().default(null),followUpOn:day.nullable().default(null),channel:z.enum(['phone','portal','in-person','other']).default('phone'),
    transmission:z.object({destination:short,occurredAt:z.string().datetime({offset:true}),reference:short}).strict().nullable().default(null)}).strict();
  if(!['respond','review','close','cancel','contact','followup-task','manual-transmission','import-form'].includes(action))throw new WorkflowError(400,'Unknown practice action.');
  const body=action==='respond'?parse(respond,raw):parse(change,raw);
  return practiceTransaction(actor,async tx=>{
    // Resolve the shared record before taking the common patient access lock;
    // re-read afterwards to serialize acceptance/revocation and responses.
    const candidate=(await tx.query<Work>(`SELECT * FROM public.practice_work_items WHERE id=$1 AND ${access}`,[body.id])).rows[0];
    if(!candidate)throw new WorkflowError(404,'Shared work is no longer available.');
    await lockPatient(tx,candidate.patient_id);
    const row=await getWork(tx,body.id);
    const hash=digest({action,body});
    const prior=(await tx.query('SELECT request_hash,version FROM public.practice_work_events WHERE id=$1 AND work_id=$2 AND actor_id=$3',[body.mutationId,row.id,actor.userId])).rows[0];
    if(prior){if(prior.request_hash!==hash)throw new WorkflowError(409,'This retry ID names different content.');return {id:row.id,version:prior.version};}
    if(row.version!==body.version)throw new WorkflowError(409,'This work changed. Reload and review the current version.');
    if(['closed','cancelled'].includes(row.state))throw new WorkflowError(409,'This work is closed. Create a new follow-up if needed.');
    let state=row.state,response=row.response,disposition=row.disposition;
    if('answers' in body) {
      if(!['open','submitted'].includes(row.state))throw new WorkflowError(409,'Reviewed responses are immutable. Ask the clinician to create a new check-in.');
      const names=row.content.questions.map(q=>q.key);
      if(Object.keys(body.answers).some(key=>!names.includes(key))||names.some(key=>!body.answers[key]))throw new WorkflowError(400,'Answer each assigned question, including not known where appropriate.');
      if(row.content.medicationUse)validateMedicationAnswers(row.content.medicationUse,body.answers);
      const patient=(await tx.query('SELECT public.practice_verified_email() AS email')).rows[0]?.email;
      const direct=(await tx.query('SELECT id FROM public.patient_portal_accounts WHERE patient_id=$1 AND lower(email)=$2 AND is_active',[row.patient_id,patient])).rows.length>0;
      response={answers:body.answers,submittedBy:actor.userId,reportedBy:row.physician_id===actor.userId?'clinician-entered':row.audience==='staff'?'staff-prepared':direct?'patient-reported':'caregiver-reported',at:new Date().toISOString()};
      state='submitted';
    } else {
      if(row.physician_id!==actor.userId)throw new WorkflowError(403,'Only the responsible clinician can approve or close this work.');
      await chart(tx,actor,row.patient_id);
      if(body.transmission&&action!=='manual-transmission')throw new WorkflowError(400,'Transmission evidence requires the explicit manual transmission action.');
      if(row.kind!=='pharmacy'&&body.decision!=='reviewed')throw new WorkflowError(400,'Pharmacy decisions are only available for pharmacy requests.');
      if(body.duplicateId) {
        if(row.kind!=='pharmacy'||body.decision!=='duplicate'||body.duplicateId===row.id)throw new WorkflowError(400,'Invalid duplicate link.');
        const original=(await tx.query("SELECT id FROM public.practice_work_items WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND kind='pharmacy'",[body.duplicateId,row.patient_id,actor.userId])).rows[0];
        if(!original)throw new WorkflowError(404,'Original pharmacy request not found for this patient.');
      }
      if(body.decision==='duplicate'&&!body.duplicateId)throw new WorkflowError(400,'Choose the original request.');
      if(action==='review') {
        if(row.content.medicationUse&&body.medicationHash!==(await medicationSnapshot(tx,actor,row.patient_id)).sourceHash)throw new WorkflowError(409,'Compare this response with the current recorded medication list before reviewing.');
        if(row.kind!=='pharmacy'&&row.state!=='submitted')throw new WorkflowError(409,'A submitted response is required before review.');
        if(body.transmission)throw new WorkflowError(400,'Review is not transmission.');
        disposition={outcome:body.outcome,decision:body.decision,duplicateId:body.duplicateId};state='reviewed';
      } else if(action==='close') {
        if(row.state!=='reviewed')throw new WorkflowError(409,'Review the exact response or pharmacy decision before closing.');
        disposition={...disposition,closedOutcome:body.outcome};state='closed';
      } else if(action==='cancel') { disposition={...disposition,cancelledReason:body.outcome};state='cancelled'; }
      else if(action==='contact') { disposition={...disposition,lastContact:body.outcome,lastContactChannel:body.channel,followUpOn:body.followUpOn}; }
      else if(action==='followup-task') {
        if(row.disposition?.followupTaskId)throw new WorkflowError(409,'A follow-up task already exists. Review or reassign that task.');
        if(!body.followUpOn)throw new WorkflowError(400,'Choose the next contact date.');
        await tx.query("INSERT INTO public.tasks(id,physician_id,patient_id,title,description,due_date,status,priority) VALUES($1,$2,$3,$4,$5,$6,'pending','medium')",[body.mutationId,actor.userId,row.patient_id,`Follow-up: ${row.title}`.slice(0,180),body.outcome,body.followUpOn]);
        disposition={...disposition,followupTaskId:body.mutationId,followUpOn:body.followUpOn};
      }
      else if(action==='manual-transmission') {
        if(row.kind!=='pharmacy'||row.state!=='reviewed'||row.disposition?.decision!=='prepared'||!body.transmission||Date.parse(body.transmission.occurredAt)>Date.now())throw new WorkflowError(409,'Record manual transmission only for a reviewed, prepared pharmacy request with evidence.');
        disposition={...disposition,manualTransmission:body.transmission,transmissionStatus:'manually-recorded-unverified',outcome:body.outcome};
      } else if(action==='import-form') {
        if(row.kind!=='form'||row.state!=='reviewed'||!row.content.templateId||!row.response)throw new WorkflowError(409,'Review the staff-prepared form first.');
        // A new draft, never an overwrite. All reviews and final approval reset.
        await tx.query("SET LOCAL app.connected_workflow_write='on'");
        await tx.query(`INSERT INTO public.clinic_pdf_drafts(id,physician_id,patient_id,template_id,answers,reviewed,state,version,mutation_id,mutation_hash)
          VALUES($1,$2,$3,$4,$5::jsonb,'[]','draft',1,$1,$6)`,[body.mutationId,actor.userId,row.patient_id,row.content.templateId,JSON.stringify(row.response.answers),hash]);
        await tx.query(`INSERT INTO public.clinic_pdf_draft_versions(draft_id,physician_id,patient_id,version,answers,reviewed,state)
          VALUES($1,$2,$3,1,$4::jsonb,'[]','draft')`,[body.mutationId,actor.userId,row.patient_id,JSON.stringify(row.response.answers)]);
        disposition={...disposition,draftId:body.mutationId};state='closed';
      }
    }
    await tx.query('UPDATE public.practice_work_items SET state=$2,response=$3::jsonb,disposition=$4::jsonb,version=version+1,updated_at=now() WHERE id=$1',[row.id,state,response===null?null:JSON.stringify(response),disposition===null?null:JSON.stringify(disposition)]);
    await tx.query(`INSERT INTO public.practice_work_events(id,work_id,physician_id,patient_id,actor_id,operation,version,payload,request_hash)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)`,[body.mutationId,row.id,row.physician_id,row.patient_id,actor.userId,action,row.version+1,JSON.stringify({response,disposition,state}),hash]);
    await log(tx,actor,row.patient_id,row.id,`practice_${action}`,row.version+1);
    return {id:row.id,version:row.version+1};
  });
}

export async function careDelegateAction(actor:Actor,action:string,raw:unknown):Promise<unknown> {
  if(action==='list') {
    const body=parse(z.object({patientId:id.optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      if(body.patientId)await chart(tx,actor,body.patientId);
      const items=(await tx.query(`SELECT id,patient_label,recipient_email,relationship,authority,scopes,state,expires_at,expires_at<=now() AS expired,physician_id=$1 AS "isOwner"
        FROM public.care_delegate_grants WHERE (physician_id=$1 OR recipient_email=public.practice_verified_email())
        AND ($2::uuid IS NULL OR patient_id=$2) ORDER BY created_at DESC,id LIMIT 101`,[actor.userId,body.patientId??null])).rows;
      return {items:items.slice(0,100),limited:items.length>100};
    });
  }
  if(action==='create') {
    const body=parse(z.object({id,patientId:id,patientIdentityHash:z.string().length(64),email:z.email().max(254).transform(v=>v.toLowerCase()),relationship:short,
      authority:z.string().trim().min(1).max(1500),scopes:z.array(z.enum(['checkin','recall'])).min(1).max(2).refine(v=>new Set(v).size===v.length),expiresAt:z.string().datetime({offset:true}),confirmed:z.literal(true)}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      await lockPatient(tx,body.patientId); const patient=await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
      const old=(await tx.query('SELECT request_hash FROM public.care_delegate_grants WHERE id=$1 AND physician_id=$2',[body.id,actor.userId])).rows[0];
      if(old){if(old.request_hash!==digest(body))throw new WorkflowError(409,'This retry ID names different consent.');return {id:body.id};}
      if(Date.parse(body.expiresAt)<=Date.now()||Date.parse(body.expiresAt)>Date.now()+366*86400000)throw new WorkflowError(400,'Set an expiry within the next year; this is a product limit, not a legal determination.');
      if(body.email===actor.email.toLowerCase())throw new WorkflowError(400,'Invite a separate caregiver account.');
      await tx.query(`INSERT INTO public.care_delegate_grants(id,physician_id,patient_id,recipient_email,patient_label,relationship,authority,scopes,expires_at,request_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[body.id,actor.userId,body.patientId,body.email,`${patient.first_name} ${patient.last_name}`,body.relationship,body.authority,body.scopes,body.expiresAt,digest(body)]);
      await log(tx,actor,body.patientId,body.id,'delegate_invited');return {id:body.id};
    });
  }
  if(!['accept','revoke'].includes(action))throw new WorkflowError(400,'Unknown caregiver action.');
  const body=parse(z.object({id,confirmed:z.literal(true)}).strict(),raw);
  return practiceTransaction(actor,async tx=>{
    const candidate=(await tx.query('SELECT * FROM public.care_delegate_grants WHERE id=$1 AND (physician_id=$2 OR recipient_email=public.practice_verified_email())',[body.id,actor.userId])).rows[0];
    if(!candidate)throw new WorkflowError(404,'Caregiver invitation not available.');
    await lockPatient(tx,candidate.patient_id);
    const row=(await tx.query('SELECT * FROM public.care_delegate_grants WHERE id=$1 FOR UPDATE',[body.id])).rows[0];
    if(action==='revoke') {
      if(row.physician_id!==actor.userId)throw new WorkflowError(403,'Only the responsible clinician can revoke this grant.');
      if(row.state==='revoked')return {id:row.id};
      await tx.query("UPDATE public.care_delegate_grants SET state='revoked' WHERE id=$1",[row.id]);
    } else {
      const email=(await tx.query('SELECT public.practice_verified_email() AS email')).rows[0].email;
      if(row.recipient_email!==email||row.expires_at<=new Date()||row.state==='revoked')throw new WorkflowError(409,'A current invitation and verified recipient account are required.');
      if(row.state==='accepted'&&row.accepted_by===actor.userId)return {id:row.id};
      await tx.query("UPDATE public.care_delegate_grants SET state='accepted',accepted_by=$2 WHERE id=$1",[row.id,actor.userId]);
    }
    await log(tx,actor,row.patient_id,row.id,`delegate_${action}`);return {id:row.id};
  });
}
