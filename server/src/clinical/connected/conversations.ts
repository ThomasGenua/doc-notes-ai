import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {chart,confirmedPatientIdentity,digest,id,parse,patientIdentity,patientIdentityHash,WorkflowError,writing,type Tx} from './shared.js';
import {calendarDay,recordDaily,replayDaily} from './daily-shared.js';
const scope=z.object({id,patientId:id});
async function conversation(tx:Tx,actor:Actor,threadId:string,patientId:string,lock=false){
  await chart(tx,actor,patientId);
  const root=(await tx.query(`SELECT id,subject FROM public.portal_messages WHERE id=$1 AND thread_root_id=id AND patient_id=$2 AND physician_id=$3 AND NOT public.portal_message_withdrawn(thread_root_id) ${lock?'FOR UPDATE':''}`,[threadId,patientId,actor.userId])).rows[0];
  if(!root)throw new WorkflowError(404,'Conversation not found.');
  const meta=(await tx.query('SELECT count(*)::integer AS total,count(*) FILTER(WHERE sender_type=\'patient\')::integer AS inbound FROM public.portal_messages WHERE thread_root_id=$1 AND patient_id=$2 AND physician_id=$3',[threadId,patientId,actor.userId])).rows[0];
  const work=(await tx.query('SELECT * FROM public.portal_conversation_work WHERE id=$1 AND physician_id=$2',[threadId,actor.userId])).rows[0];
  const latestIncoming=(await tx.query("SELECT id,subject FROM public.portal_messages WHERE thread_root_id=$1 AND physician_id=$2 AND sender_type='patient' ORDER BY created_at DESC,id DESC LIMIT 1",[threadId,actor.userId])).rows[0]??null;
  const state=meta.inbound>(work?.handled_count??0)?'needs_action':work?.state??'waiting_patient';
  return {root,meta,work,latestIncoming,state,version:work?.version??0,hash:digest({id:threadId,total:meta.total,inbound:meta.inbound,version:work?.version??0})};
}
export async function conversationAction(actor:Actor,action:string,raw:unknown):Promise<unknown>{
  if(action==='list'){
    const body=parse(z.object({state:z.enum(['all','needs_action','waiting_patient','resolved']).default('needs_action'),query:z.string().trim().max(100).default(''),dueOnly:z.boolean().default(false),waitingOnly:z.boolean().default(false),cursor:z.object({at:z.string().datetime({offset:true}),id}).strict().optional()}).strict(),raw);
    return withActor(actor,async tx=>{
      const rows=(await tx.query(`WITH threads AS (
        SELECT r.id,r.patient_id,r.subject,p.first_name,p.last_name,
          count(m.id) FILTER(WHERE m.sender_type='patient' AND NOT m.is_read)::integer AS unread,max(m.created_at) AS last_activity,w.follow_up_on,
          CASE WHEN count(m.id) FILTER(WHERE m.sender_type='patient')>coalesce(w.handled_count,0) THEN 'needs_action' ELSE coalesce(w.state,'waiting_patient') END AS state
        FROM public.portal_messages r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id AND p.archived_at IS NULL
        JOIN public.portal_messages m ON m.thread_root_id=r.id AND m.physician_id=r.physician_id
        LEFT JOIN public.portal_conversation_work w ON w.id=r.id AND w.physician_id=r.physician_id
        WHERE r.physician_id=$1 AND r.thread_root_id=r.id AND NOT public.portal_message_withdrawn(r.thread_root_id)
          AND (p.first_name||' '||p.last_name ILIKE $4 OR r.subject ILIKE $4 OR EXISTS(SELECT 1 FROM public.portal_messages s WHERE s.thread_root_id=r.id AND s.physician_id=$1 AND s.content ILIKE $4))
        GROUP BY r.id,r.patient_id,r.subject,p.first_name,p.last_name,w.handled_count,w.state,w.follow_up_on
      ) SELECT *,to_char(last_activity AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at,
        (state<>'resolved' AND follow_up_on<=public.clinic_today()) AS follow_up_due,
        (state='waiting_patient' AND last_activity<now()-interval '7 days') AS waiting_too_long
        FROM threads WHERE ($3='all' OR state=$3) AND ($2::timestamptz IS NULL OR (last_activity,id)<($2::timestamptz,$7::uuid))
        AND (NOT $5 OR (state<>'resolved' AND follow_up_on<=public.clinic_today()))
        AND (NOT $6 OR (state='waiting_patient' AND last_activity<now()-interval '7 days'))
        ORDER BY last_activity DESC,id DESC LIMIT 21`,[actor.userId,body.cursor?.at??null,body.state,`%${body.query.replace(/[\\%_]/g,'\\$&')}%`,body.dueOnly,body.waitingOnly,body.cursor?.id??null])).rows;
      return {items:rows.slice(0,20),nextCursor:rows.length>20?{at:rows[19].cursor_at,id:rows[19].id}:null};
    });
  }
  if(action==='read'){
    const body=parse(scope.extend({before:z.object({at:z.string().datetime({offset:true}),id}).strict().optional()}).strict(),raw);
    return withActor(actor,async tx=>{
      const thread=await conversation(tx,actor,body.id,body.patientId),patient=await patientIdentity(tx,actor,body.patientId);
      const rows=(await tx.query(`SELECT id,sender_type,subject,content,is_read,read_at,created_at,reply_to_message_id,
        to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
        FROM public.portal_messages WHERE thread_root_id=$1 AND patient_id=$2 AND physician_id=$3
        AND ($4::timestamptz IS NULL OR (created_at,id)<($4::timestamptz,$5::uuid)) ORDER BY created_at DESC,id DESC LIMIT 51`,[body.id,body.patientId,actor.userId,body.before?.at??null,body.before?.id??null])).rows;
      const accounts=(await tx.query('SELECT id,email FROM public.patient_portal_accounts WHERE patient_id=$1 AND is_active=true ORDER BY id',[body.patientId])).rows;
      return {id:body.id,patient,patientIdentityHash:patientIdentityHash(patient),state:thread.state,version:thread.version,threadHash:thread.hash,
        draft:thread.work?.draft??'',draftState:thread.work?.draft_state??thread.state,outcome:thread.work?.draft_outcome??thread.work?.outcome??'',followUpOn:thread.work?.follow_up_on??null,draftFollowUpOn:thread.work?.draft_state?thread.work.draft_follow_up_on:thread.work?.follow_up_on??null,accounts,accountsHash:digest(accounts),replyTo:thread.latestIncoming?.id??null,
        messages:rows.slice(0,50).reverse(),older:rows.length>50?{at:rows[49].cursor_at,id:rows[49].id}:null};
    });
  }
  if(action==='mark-read'){
    const body=parse(scope.extend({messages:z.array(id).min(1).max(50)}).strict(),raw);
    return withActor(actor,async tx=>{await conversation(tx,actor,body.id,body.patientId);await tx.query("UPDATE public.portal_messages SET is_read=true WHERE id=ANY($1::uuid[]) AND thread_root_id=$2 AND patient_id=$3 AND physician_id=$4 AND sender_type='patient'",[body.messages,body.id,body.patientId,actor.userId]);return {recorded:true};});
  }
  const body=parse(scope.extend({mutationId:id,version:z.number().int().nonnegative(),threadHash:z.string().length(64),draft:z.string().max(3000),
    state:z.enum(['needs_action','waiting_patient','resolved']),outcome:z.string().trim().max(2000),followUpOn:calendarDay.nullable().default(null),patientIdentityHash:z.string().length(64),accountsHash:z.string().length(64),confirmed:z.boolean()}).strict(),raw);
  if(!['save','send','status'].includes(action))throw new WorkflowError(400,'Unknown conversation action.');
  return withActor(actor,async tx=>{
    const request={action,...body},replay=await replayDaily(tx,actor,body.mutationId,request);if(replay)return replay;
    const thread=await conversation(tx,actor,body.id,body.patientId,true);
    if(thread.version!==body.version||thread.hash!==body.threadHash)throw new WorkflowError(409,'The conversation changed. Reload before continuing. Your unsaved wording has not been sent.');
    await writing(tx);
    let draft=body.draft,state=thread.work?.state??'waiting_patient',outcome=thread.work?.outcome??'',handled=thread.work?.handled_count??0,messageId:string|null=null;
    if(action!=='save'){
      if(!body.confirmed)throw new WorkflowError(400,'Explicit patient and action confirmation is required.');
      await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
      if(action==='send'){
        if(!draft.trim()||!thread.latestIncoming)throw new WorkflowError(400,'A nonempty reply to an incoming patient message is required.');
        const accounts=(await tx.query('SELECT id,email FROM public.patient_portal_accounts WHERE patient_id=$1 AND is_active=true ORDER BY id FOR SHARE',[body.patientId])).rows;
        if(!accounts.length||digest(accounts)!==body.accountsHash)throw new WorkflowError(409,'Portal recipients changed. Reload and confirm the intended recipients.');
        messageId=randomUUID();await tx.query("INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content,reply_to_message_id) VALUES($1,$2,$3,'physician',$4,$5,$6)",[messageId,body.patientId,actor.userId,`Re: ${String(thread.root.subject).replace(/^Re:\s*/,'')}`.slice(0,200),draft.trim(),thread.latestIncoming.id]);
        state='waiting_patient';draft='';outcome='';
      }else{state=body.state;outcome=body.outcome;if(state==='resolved'&&outcome.length<5)throw new WorkflowError(400,'Record the clinical disposition before resolving the conversation.');}
      handled=thread.meta.inbound;
    }
    const work=(await tx.query(`INSERT INTO public.portal_conversation_work(id,physician_id,patient_id,state,handled_count,draft,outcome,draft_state,draft_outcome,follow_up_on,draft_follow_up_on)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO UPDATE SET state=$4,handled_count=$5,draft=$6,outcome=$7,draft_state=$8,draft_outcome=$9,follow_up_on=$10,draft_follow_up_on=$11,version=portal_conversation_work.version+1,updated_at=now() RETURNING version`,[body.id,actor.userId,body.patientId,state,handled,draft,outcome,action==='save'?body.state:null,action==='save'?body.outcome:null,action==='save'?thread.work?.follow_up_on??null:state==='resolved'?null:body.followUpOn,action==='save'?body.followUpOn:null])).rows[0];
    return recordDaily(tx,actor,body.patientId,'conversation',body.id,body.mutationId,request,{action,state,outcome,followUpOn:body.followUpOn}, {version:work.version,messageId});
  });
}
