import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { audit, chart, digest, id, parse, WorkflowError, writing } from './shared.js';
import { groundedModel, readSources, sourceHash, verifyEvidence } from './sources.js';
import { calendarDay } from './referral-exceptions.js';

const base = z.object({patientId:id,documentId:id});
export const documentActionItem = z.object({id,kind:z.enum(['task','message']),title:z.string().trim().min(1).max(200),
  text:z.string().trim().min(1).max(3000),quote:z.string().min(10).max(2500),dueDate:calendarDay.nullable(),
  decision:z.enum(['pending','approve','reject'])}).strict();
const items = z.array(documentActionItem).max(20).refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length);
export type DocumentActionItem = z.infer<typeof documentActionItem>;
interface Review {id:string;patient_id:string;document_id:string;source_hash:string;actions:DocumentActionItem[];state:string;version:number;mutation_id:string;mutation_hash:string}
export const actionFingerprint=(item:DocumentActionItem,sourceHash='')=>digest({kind:item.kind,sourceHash,quote:item.quote.replace(/\s+/g,' ').trim().toLocaleLowerCase()});
export function requireDecisions(actions:DocumentActionItem[]) {
  if(!actions.length || actions.some(item=>item.decision==='pending'))throw new WorkflowError(400,'Approve or reject every proposed action before recording the review.');
  const approved=actions.filter(item=>item.decision==='approve');
  if(new Set(approved.map(item=>actionFingerprint(item))).size!==approved.length)throw new WorkflowError(409,'Duplicate actions use the same supporting passage. Combine them before approving.');
  return approved;
}
export async function documentActions(actor:Actor,action:string,raw:unknown) {
  if(action==='package'){
    const body=parse(base.strict(),raw);
    return withActor(actor,async tx=>{
      const sources=await readSources(tx,actor,body.patientId,[{id:body.documentId,kind:'document'}]),hash=sourceHash(sources);
      const tasks=(await tx.query(`SELECT t.id,t.title,t.status,t.due_date,t.updated_at,
        r.source_stamp=public.clinic_document_source_stamp(r.document_id) AS source_current
        FROM public.document_action_receipts r JOIN public.tasks t ON t.id=r.task_id AND t.physician_id=r.physician_id AND t.patient_id=r.patient_id
        WHERE r.document_id=$1 AND r.patient_id=$2 AND r.physician_id=$3 ORDER BY t.created_at DESC,t.id LIMIT 101`,[body.documentId,body.patientId,actor.userId])).rows;
      const messages=(await tx.query(`SELECT r.id AS review_id,a->>'id' AS action_id,a->>'title' AS title,r.source_hash=$4 AS source_current,
        d.id IS NOT NULL AS composer_saved,m.created_at AS sent_at,m.read_at,
        (SELECT min(reply.created_at) FROM public.portal_messages reply WHERE reply.reply_to_message_id=m.id AND reply.sender_type='patient' AND reply.patient_id=m.patient_id AND reply.physician_id=m.physician_id) AS replied_at
        FROM public.document_action_reviews r CROSS JOIN LATERAL jsonb_array_elements(r.actions) a
        LEFT JOIN public.document_message_drafts d ON d.review_id=r.id AND d.action_id=(a->>'id')::uuid AND d.physician_id=r.physician_id
        LEFT JOIN public.document_message_releases rel ON rel.review_id=r.id AND rel.action_id=(a->>'id')::uuid AND rel.physician_id=r.physician_id
        LEFT JOIN public.portal_messages m ON m.id=rel.message_id AND m.physician_id=r.physician_id AND m.patient_id=r.patient_id
        WHERE r.document_id=$1 AND r.patient_id=$2 AND r.physician_id=$3 AND r.state='applied' AND a->>'kind'='message' AND a->>'decision'='approve'
        ORDER BY r.created_at DESC,r.id,a->>'id' LIMIT 101`,[body.documentId,body.patientId,actor.userId,hash])).rows;
      const medication=(await tx.query('SELECT id,source_hash=$4 AS source_current,created_at,jsonb_array_length(changes) AS change_count FROM public.medication_comparison_reviews WHERE document_id=$1 AND patient_id=$2 AND physician_id=$3 ORDER BY created_at DESC,id DESC LIMIT 1',[body.documentId,body.patientId,actor.userId,hash])).rows[0]??null;
      const draft=(await tx.query("SELECT id,version,source_hash=$4 AS source_current,jsonb_array_length(actions) AS count FROM public.document_action_reviews WHERE document_id=$1 AND patient_id=$2 AND physician_id=$3 AND state='draft'",[body.documentId,body.patientId,actor.userId,hash])).rows[0]??null;
      return {checkedAt:new Date().toISOString(),sourceHash:hash,tasks:tasks.slice(0,100),messages:messages.slice(0,100),medication,draft,truncated:tasks.length>100||messages.length>100};
    });
  }
  if(action==='prepare') {
    const body=parse(base.strict(),raw);
    return withActor(actor,async tx=>{
      const sources=await readSources(tx,actor,body.patientId,[{id:body.documentId,kind:'document'}]);
      const patient=(await tx.query('SELECT first_name,last_name,date_of_birth FROM public.patients WHERE id=$1 AND physician_id=$2',[body.patientId,actor.userId])).rows[0];
      const reviews=(await tx.query<Review>('SELECT * FROM public.document_action_reviews WHERE document_id=$1 AND patient_id=$2 AND physician_id=$3 ORDER BY created_at DESC LIMIT 21',[body.documentId,body.patientId,actor.userId])).rows;
      const draft=(await tx.query<Review>("SELECT * FROM public.document_action_reviews WHERE document_id=$1 AND patient_id=$2 AND physician_id=$3 AND state='draft'",[body.documentId,body.patientId,actor.userId])).rows[0] ?? null;
      const duplicates=(await tx.query(`SELECT d.id,d.file_name FROM public.document_text_reviews r JOIN public.document_text_reviews other ON other.physician_id=r.physician_id AND other.patient_id=r.patient_id AND other.document_id<>r.document_id AND other.state='approved' AND other.pages=r.pages
        JOIN public.patient_documents d ON d.id=other.document_id AND d.patient_id=other.patient_id AND d.physician_id=other.physician_id
        WHERE r.document_id=$1 AND r.patient_id=$2 AND r.physician_id=$3 LIMIT 10`,[body.documentId,body.patientId,actor.userId])).rows;
      return {source:sources[0],sourceHash:sourceHash(sources),patient,draft,history:reviews.filter(r=>r.state!=='draft').slice(0,20),duplicates};
    });
  }
  if(action==='suggest') {
    const body=parse(base.extend({sourceHash:z.string().length(64)}).strict(),raw);
    const result=await groundedModel(actor,body.patientId,[{id:body.documentId,kind:'document'}],'ai:document-actions',
      'Extract ONLY explicitly documented follow-up actions and optional draft patient messages from the selected reviewed document. Do not diagnose, prescribe, invent deadlines or urgency, or turn conditional, declined, historical or completed actions into new tasks. A message must not add medical advice. Return {"actions":[{"kind":"task|message","title":"short label","text":"draft text","quote":"unique verbatim supporting passage"}]}. Up to 10 actions; an empty list is valid. All outputs require clinician review.',{});
    if(result.hash!==body.sourceHash)throw new WorkflowError(409,'The document changed. Reload before suggesting actions.');
    const proposed=parse(z.object({actions:z.array(documentActionItem.omit({id:true,dueDate:true,decision:true})).max(10)}).strict(),result.output).actions;
    for(const item of proposed)verifyEvidence([{sourceId:body.documentId,quote:item.quote}],result.sources);
    return {actions:proposed.map(item=>({...item,id:randomUUID(),dueDate:null,decision:'pending' as const}))};
  }
  if(!['save','apply','dismiss'].includes(action))throw new WorkflowError(400,'Unknown document action.');
  const body=parse(base.extend({id,sourceHash:z.string().length(64),version:z.number().int().nonnegative(),mutationId:id,
    actions:items,patientConfirmed:z.boolean(),confirmed:z.boolean()}).strict(),raw);
  if(action==='apply' && (!body.patientConfirmed || !body.confirmed))throw new WorkflowError(400,'Confirm the patient match and each action before applying.');
  return withActor(actor,async tx=>{
    await chart(tx,actor,body.patientId); await writing(tx);
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`document-actions:${actor.userId}:${body.documentId}`]);
    const prior=(await tx.query<Review>('SELECT * FROM public.document_action_reviews WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR UPDATE',[body.id,body.patientId,actor.userId])).rows[0];
    const hash=digest({action,body});
    if(prior?.mutation_id===body.mutationId){if(prior.mutation_hash!==hash)throw new WorkflowError(409,'This retry ID names different content.');return {item:prior};}
    if((prior?.version ?? 0)!==body.version || (prior && (prior.state!=='draft' || prior.document_id!==body.documentId || prior.source_hash!==body.sourceHash)))throw new WorkflowError(409,'This review changed. Reload before saving.');
    if(action==='dismiss' && !prior)throw new WorkflowError(404,'Saved draft not found.');
    if(action!=='dismiss'){
      // Hold the stored review and document identity stable through the atomic commit.
      await tx.query('SELECT id FROM public.patient_documents WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR SHARE',[body.documentId,body.patientId,actor.userId]);
      await tx.query('SELECT id FROM public.document_text_reviews WHERE document_id=$1 AND patient_id=$2 AND physician_id=$3 FOR SHARE',[body.documentId,body.patientId,actor.userId]);
      const sources=await readSources(tx,actor,body.patientId,[{id:body.documentId,kind:'document'}]);
      if(sourceHash(sources)!==body.sourceHash)throw new WorkflowError(409,'The approved document changed. Your edits remain available; dismiss the stale draft and review the current source.');
      for(const item of body.actions)verifyEvidence([{sourceId:body.documentId,quote:item.quote}],sources);
    }
    const other=(await tx.query("SELECT id FROM public.document_action_reviews WHERE physician_id=$1 AND document_id=$2 AND state='draft' AND id<>$3",[actor.userId,body.documentId,body.id])).rows[0];
    if(other)throw new WorkflowError(409,'Another draft exists for this document. Reload to resume it.');
    const approved=action==='apply'?requireDecisions(body.actions):[];
    for(const item of approved){
      if((await tx.query('SELECT id FROM public.document_action_receipts WHERE physician_id=$1 AND document_id=$2 AND fingerprint=$3',[actor.userId,body.documentId,actionFingerprint(item,body.sourceHash)])).rowCount)
        throw new WorkflowError(409,'An action from this passage was already recorded. Review its history instead of duplicating it.');
    }
    const state=action==='apply'?'applied':action==='dismiss'?'dismissed':'draft';
    const row=(await tx.query<Review>(`INSERT INTO public.document_action_reviews(id,physician_id,patient_id,document_id,source_hash,actions,state,mutation_id,mutation_hash)
      VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9) ON CONFLICT(id) DO UPDATE SET actions=$6::jsonb,state=$7,version=document_action_reviews.version+1,mutation_id=$8,mutation_hash=$9,updated_at=now() RETURNING *`,
      [body.id,actor.userId,body.patientId,body.documentId,body.sourceHash,JSON.stringify(action==='dismiss'?prior!.actions:body.actions),state,body.mutationId,hash])).rows[0]!;
    for(const item of approved){
      const taskId=item.kind==='task'?randomUUID():null;
      if(taskId)await tx.query(`INSERT INTO public.tasks(id,physician_id,patient_id,title,description,due_date,task_type,status)
        VALUES($1,$2,$3,$4,$5,$6,'general','pending')`,[taskId,actor.userId,body.patientId,item.title,
        `${item.text}\n\nReviewed document: ${body.documentId}\nSupporting passage: ${item.quote}`,item.dueDate]);
      await tx.query(`INSERT INTO public.document_action_receipts(id,physician_id,patient_id,document_id,review_id,fingerprint,kind,task_id,source_stamp) VALUES($1,$2,$3,$4,$5,$6,$7,$8,public.clinic_document_source_stamp($4))`,
        [randomUUID(),actor.userId,body.patientId,body.documentId,body.id,actionFingerprint(item,body.sourceHash),item.kind,taskId]);
    }
    await audit(tx,actor,body.patientId,'document_action_review_changed',body.id,{state,version:row.version,approved_count:approved.length});
    return {item:row};
  });
}
