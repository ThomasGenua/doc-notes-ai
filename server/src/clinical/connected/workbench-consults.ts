import { z } from 'zod';
import type { Actor } from '../../db.js';
import { confirmedPatientIdentity, digest, id, parse, WorkflowError, writing, type Tx } from './shared.js';
import { practiceTransaction } from './practice-work.js';
import { currentWorkbench, ownedWorkbench, workbenchAudit } from './workbench.js';

// The recipient is never granted a patient/chart policy. Only an immutable,
// explicitly selected packet is returned, after verifying its original sources.
async function packet(tx:Tx,actor:Actor,consultId:string,active:boolean) {
  const row=(await tx.query(`SELECT * FROM public.workbench_consults WHERE id=$1 AND public.workbench_consult_access(id) FOR UPDATE`,[consultId])).rows[0];
  if(!row)throw new WorkflowError(404,'Consultation packet is no longer available.');
  const claims=JSON.stringify({sub:actor.userId,role:'authenticated'});
  try {
    // The principal is derived solely from the authorized stored grant, never
    // caller input. Restore claims before reading comments or recording access.
    await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:row.physician_id,role:'authenticated'})]);
    const owner={userId:row.physician_id,email:''};
    const work=await ownedWorkbench(tx,owner,row.patient_id,row.workbench_id);
    if((active||actor.userId!==row.physician_id)&&(row.revoked||new Date(row.expires_at).getTime()<=Date.now()||work.version!==row.workbench_version))throw new WorkflowError(409,'This packet expired, was revoked or needs a fresh reviewed share.');
    await currentWorkbench(tx,owner,row.patient_id,work.payload);
    await tx.query('SELECT id FROM public.practice_members WHERE practice_id=$1 AND user_id=ANY($2::uuid[]) ORDER BY id FOR SHARE',[row.practice_id,[row.physician_id,row.recipient_id]]);
    if((active||actor.userId!==row.physician_id)&&!(await tx.query('SELECT public.workbench_provider($1,$2) AND public.workbench_provider($1,$3) AS ok',[row.practice_id,row.physician_id,row.recipient_id])).rows[0]?.ok)throw new WorkflowError(404,'Active provider membership is required.');
  } finally {await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[claims]);}
  return row;
}
export async function workbenchConsultAction(actor:Actor,action:string,raw:unknown):Promise<unknown> {
  if(action==='list'){
    const body=parse(z.object({cursor:id.optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const rows=(await tx.query('SELECT id,workbench_id,workbench_version,expires_at,revoked,physician_id=$1 AS is_owner FROM public.workbench_consults WHERE public.workbench_consult_access(id) AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT 21',[actor.userId,body.cursor??null])).rows;
      return {items:rows.slice(0,20),nextCursor:rows.length>20?rows[19]!.id:null};
    });
  }
  if(action==='create'){
    const body=parse(z.object({id,workbenchId:id,patientId:id,version:z.number().int().positive(),patientIdentityHash:z.string().length(64),recipientId:id,practiceId:id,rowIds:z.array(id).min(1).max(60).refine(v=>new Set(v).size===v.length),days:z.number().int().min(1).max(30),confirmed:z.literal(true)}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const work=await ownedWorkbench(tx,actor,body.patientId,body.workbenchId);
      await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
      const hash=digest(body),prior=(await tx.query('SELECT request_hash,revoked,expires_at FROM public.workbench_consults WHERE id=$1 AND physician_id=$2',[body.id,actor.userId])).rows[0];
      if(prior&&(prior.request_hash!==hash||prior.revoked||new Date(prior.expires_at).getTime()<=Date.now()))throw new WorkflowError(409,'This share ID names different content or an inactive packet. Review a new packet.');
      if(work.version!==body.version)throw new WorkflowError(409,'Reload and review the saved workbench before sharing.');
      await currentWorkbench(tx,actor,body.patientId,work.payload);
      await tx.query('SELECT id FROM public.practice_members WHERE practice_id=$1 AND user_id=ANY($2::uuid[]) ORDER BY id FOR SHARE',[body.practiceId,[actor.userId,body.recipientId]]);
      if(body.recipientId===actor.userId||!(await tx.query('SELECT public.workbench_provider($1,$2) AND public.workbench_provider($1,$3) AS ok',[body.practiceId,actor.userId,body.recipientId])).rows[0]?.ok)throw new WorkflowError(403,'Choose an active provider in your practice.');
      if(prior)return {id:body.id,shared:true,notified:false};
      const rows=body.rowIds.map(id=>work.payload.rows.find(r=>r.id===id));
      if(rows.some(r=>!r)||!work.payload.questions.length)throw new WorkflowError(400,'Select existing review rows and record consultation questions.');
      const patient=await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
      const selected={patient:{first_name:patient.first_name,last_name:patient.last_name,date_of_birth:patient.date_of_birth},title:work.title,rows,questions:work.payload.questions,
        notice:'Selected excerpts only; not the complete chart. Comments are colleague input, not signed orders or a treatment plan.'};
      await writing(tx);
      await tx.query("INSERT INTO public.workbench_consults(id,workbench_id,physician_id,patient_id,recipient_id,practice_id,workbench_version,packet,expires_at,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,now()+($9::int*interval '1 day'),$10)",[body.id,work.id,actor.userId,body.patientId,body.recipientId,body.practiceId,work.version,JSON.stringify(selected),body.days,hash]);
      await workbenchAudit(tx,actor,body.patientId,body.id,'selected_packet_shared');return {id:body.id,shared:true,notified:false};
    });
  }
  if(action==='revoke'){
    const body=parse(z.object({id,confirmed:z.literal(true)}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      // Owner may revoke even when a source is unavailable (RLS select can hide
      // it); no copied content is returned and no grant can be reactivated.
      await writing(tx);
      const updated=(await tx.query('UPDATE public.workbench_consults SET revoked=true WHERE id=$1 AND physician_id=$2 AND NOT revoked RETURNING patient_id',[body.id,actor.userId])).rows[0];
      if(updated)await workbenchAudit(tx,actor,updated.patient_id,body.id,'selected_packet_revoked');
      return {revoked:true};
    });
  }
  if(action==='read'){
    const body=parse(z.object({id,before:z.object({at:z.string().datetime({offset:true}),id}).strict().optional()}).strict(),raw);
    return practiceTransaction(actor,async tx=>{const row=await packet(tx,actor,body.id,false);
      const comments=(await tx.query('SELECT id,actor_id,body,created_at FROM public.workbench_comments WHERE consult_id=$1 AND public.workbench_consult_access(consult_id) AND ($2::timestamptz IS NULL OR (created_at,id)<($2::timestamptz,$3::uuid)) ORDER BY created_at DESC,id DESC LIMIT 31',[body.id,body.before?.at??null,body.before?.id??null])).rows;
      await workbenchAudit(tx,actor,row.patient_id,row.id,'selected_packet_viewed');
      return {packet:row.packet,id:row.id,isOwner:row.physician_id===actor.userId,expiresAt:row.expires_at,revoked:row.revoked,comments:comments.slice(0,30),before:comments.length>30?{at:comments[29]!.created_at.toISOString(),id:comments[29]!.id}:null};});
  }
  if(action==='comment'){
    const body=parse(z.object({id,commentId:id,body:z.string().trim().min(1).max(3000),confirmed:z.literal(true)}).strict(),raw);
    return practiceTransaction(actor,async tx=>{const row=await packet(tx,actor,body.id,true);
      const prior=(await tx.query('SELECT body,consult_id FROM public.workbench_comments WHERE id=$1 AND actor_id=$2',[body.commentId,actor.userId])).rows[0];
      if(prior){if(prior.body!==body.body||prior.consult_id!==body.id)throw new WorkflowError(409,'This comment ID names different input.');return {id:body.commentId};}
      await writing(tx);await tx.query('INSERT INTO public.workbench_comments(id,consult_id,physician_id,patient_id,actor_id,body) VALUES($1,$2,$3,$4,$5,$6)',[body.commentId,row.id,row.physician_id,row.patient_id,actor.userId,body.body]);
      await workbenchAudit(tx,actor,row.patient_id,row.id,'colleague_comment_added');return {id:body.commentId};});
  }
  throw new WorkflowError(400,'Unknown consultation action.');
}
