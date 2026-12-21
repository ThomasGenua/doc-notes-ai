import { z } from 'zod';
import { withActor,type Actor } from '../../db.js';
import { audit,chart,digest,id,parse,WorkflowError,writing } from './shared.js';
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v);
const kinds=['result','referral','task','handoff','conversation','expected','document','correction','note','care','practice','workbench','workbench_consult'] as const;
const cursor=z.object({due:day,kind:z.enum(kinds),id,rank:z.int().min(0).max(3).optional()}).strict();
export async function inboxAction(actor:Actor,action:string,raw:unknown) {
  if(action==='read-referral') {
    const body=parse(z.object({id,patientId:id}).strict(),raw);
    return withActor(actor,async tx=>{
      await chart(tx,actor,body.patientId);
      const referral=(await tx.query(`SELECT id,reason,notes,report_summary,updated_at::text AS source_stamp
        FROM public.referrals WHERE id=$1 AND patient_id=$2 AND physician_id=$3`,[body.id,body.patientId,actor.userId])).rows[0];
      if(!referral)throw new WorkflowError(404,'Referral not found.');
      return {referral};
    });
  }
  if(action==='options')return withActor(actor,async tx=>{
    await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:actor.userId,role:'authenticated'})]);
    return {
    members:(await tx.query('SELECT * FROM public.task_handoff_members()')).rows,
    coverage:(await tx.query('SELECT practice_id,backup_id,starts_on::text,ends_on::text,version,enabled,response FROM public.clinic_work_coverage WHERE physician_id=$1',[actor.userId])).rows[0] ?? null,
  };});
  if(action==='read-task') {
    const body=parse(z.object({id}).strict(),raw);
    return withActor(actor,async tx=>{
      const task=(await tx.query(`SELECT t.id,t.title,t.description,t.status,t.due_date::text,t.updated_at::text,h.id AS handoff_id,public.clinic_link_current(t.id) AS source_current
        FROM public.tasks t LEFT JOIN public.patients p ON p.id=t.patient_id LEFT JOIN public.task_handoffs h ON h.task_id=t.id
        WHERE t.id=$1 AND t.physician_id=$2 AND (t.patient_id IS NULL OR (p.physician_id=$2 AND p.archived_at IS NULL))`,[body.id,actor.userId])).rows[0];
      if(!task)throw new WorkflowError(404,'Active task not found.');return {task};
    });
  }
  if(action==='list') {
    const body=parse(z.object({kind:z.enum(kinds).optional(),daily:z.boolean().default(false),overdueOnly:z.boolean().default(false),attentionOnly:z.boolean().default(false),
      prioritize:z.boolean().default(false),gapsOnly:z.boolean().default(false),cursor:cursor.optional()})
      .strict().refine(b => !b.cursor || b.prioritize === (b.cursor.rank !== undefined)),raw);
    return withActor(actor,async tx=>{
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:actor.userId,role:'authenticated'})]);
      const rows=(await tx.query(`WITH items AS (
        SELECT 'result'::text AS kind,r.id,r.patient_id,r.title,r.state,least(CASE WHEN r.state<>'completed' THEN r.due_date END,CASE WHEN cw.state='open' THEN cw.follow_up_on END) AS due_date,public.clinic_result_source_stamp(r.id) AS source_stamp,NULL::text AS updated_at,
          NULL::uuid AS letter_id,true AS is_owner,NULL::uuid AS handoff_id,(cw.state='open' AND cw.follow_up_on<=public.clinic_today()) AS needs_attention,r.physician_id AS accountable_id,r.physician_id AS assigned_id
          FROM public.result_followthrough r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id
          LEFT JOIN public.result_contact_work cw ON cw.id=r.id AND cw.physician_id=r.physician_id
          WHERE r.physician_id=$1 AND p.archived_at IS NULL
          AND NOT EXISTS(SELECT 1 FROM public.document_filing_corrections c WHERE r.source_kind='document' AND c.document_id=r.source_id)
          AND (r.state<>'completed' OR cw.state='open' OR EXISTS(
            SELECT 1 FROM public.clinic_action_links l JOIN public.tasks t ON t.id=l.task_id AND t.physician_id=l.physician_id
            WHERE l.physician_id=$1 AND l.source_kind='result' AND l.source_id=r.id AND t.status NOT IN ('completed','cancelled')))
        UNION ALL
        SELECT 'referral',r.id,r.patient_id,r.specialist_name,
          CASE WHEN e.state='open' THEN 'needs_attention' WHEN r.status='cancelled' THEN 'cancelled' WHEN r.acknowledged_at IS NOT NULL THEN 'completed' WHEN r.report_received_at IS NOT NULL THEN 'awaiting-review' WHEN r.sent_at IS NOT NULL OR r.provider_confirmed_at IS NOT NULL THEN 'awaiting-report' ELSE 'not-sent' END,
          CASE WHEN e.state='open' THEN e.due_date ELSE NULL::date END,r.updated_at::text,NULL::text,r.chart_letter_id,true,NULL::uuid,(r.report_received_at IS NOT NULL OR e.state='open'),r.physician_id,r.physician_id
          FROM public.referrals r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id
          LEFT JOIN public.referral_exceptions e ON e.id=r.id AND e.physician_id=r.physician_id
          WHERE r.physician_id=$1 AND p.archived_at IS NULL AND ((r.status<>'cancelled' AND r.acknowledged_at IS NULL) OR e.state='open' OR EXISTS(
            SELECT 1 FROM public.clinic_action_links l JOIN public.tasks t ON t.id=l.task_id AND t.physician_id=l.physician_id
            WHERE l.physician_id=$1 AND l.source_kind='referral' AND l.source_id=r.id AND t.status NOT IN ('completed','cancelled')))
        UNION ALL
        SELECT 'task',t.id,t.patient_id,t.title,t.status,t.due_date,t.updated_at::text,t.updated_at::text,NULL::uuid,true,h.id,
          (h.state IN ('needs_attention','submitted') OR NOT public.clinic_link_current(t.id) OR h.source_updated_at<>t.updated_at),t.physician_id,coalesce(h.assignee_id,t.physician_id)
          FROM public.tasks t LEFT JOIN public.patients p ON p.id=t.patient_id LEFT JOIN public.task_handoffs h ON h.task_id=t.id AND h.state NOT IN ('accepted','cancelled')
          WHERE t.physician_id=$1 AND t.status NOT IN ('completed','cancelled') AND (t.patient_id IS NULL OR (p.physician_id=$1 AND p.archived_at IS NULL))
        UNION ALL
        SELECT 'handoff',h.id,NULL::uuid,h.title,h.state,h.due_date,h.version::text,NULL::text,NULL::uuid,false,h.id,
          h.state='needs_attention',h.physician_id,h.assignee_id FROM public.task_handoffs h
          WHERE h.assignee_id=$1 AND h.physician_id<>$1 AND h.state NOT IN ('accepted','cancelled') AND public.task_handoff_visible(h.id)
        UNION ALL
        SELECT 'conversation',r.id,r.patient_id,r.subject,
          CASE WHEN count(m.id) FILTER(WHERE m.sender_type='patient')>coalesce(w.handled_count,0) THEN 'needs_action' ELSE coalesce(w.state,'waiting_patient') END,
          w.follow_up_on,NULL::text,NULL::text,NULL::uuid,true,NULL::uuid,
          (count(m.id) FILTER(WHERE m.sender_type='patient')>coalesce(w.handled_count,0) OR w.follow_up_on<=public.clinic_today() OR max(m.created_at)<now()-interval '7 days'),r.physician_id,r.physician_id
          FROM public.portal_messages r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id AND p.archived_at IS NULL
          JOIN public.portal_messages m ON m.thread_root_id=r.id AND m.physician_id=r.physician_id
          LEFT JOIN public.portal_conversation_work w ON w.id=r.id AND w.physician_id=r.physician_id
          WHERE $8 AND r.physician_id=$1 AND r.thread_root_id=r.id AND NOT public.portal_message_withdrawn(r.id)
          GROUP BY r.id,w.follow_up_on,w.handled_count,w.state
          HAVING count(m.id) FILTER(WHERE m.sender_type='patient')>coalesce(w.handled_count,0) OR coalesce(w.state,'waiting_patient')<>'resolved'
        UNION ALL
        SELECT 'expected',r.id,r.patient_id,r.title,r.state,r.expected_on,NULL::text,NULL::text,NULL::uuid,true,NULL::uuid,r.expected_on<=public.clinic_today(),r.physician_id,r.physician_id
          FROM public.expected_results r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id AND p.archived_at IS NULL WHERE $8 AND r.physician_id=$1 AND r.state='awaiting'
        UNION ALL
        SELECT 'document',d.id,d.patient_id,d.file_name,coalesce(r.state,'not_started'),NULL::date,NULL::text,NULL::text,NULL::uuid,true,NULL::uuid,true,d.physician_id,d.physician_id
          FROM public.patient_documents d JOIN public.patients p ON p.id=d.patient_id AND p.physician_id=d.physician_id AND p.archived_at IS NULL
          LEFT JOIN public.document_text_reviews r ON r.document_id=d.id AND r.patient_id=d.patient_id AND r.physician_id=d.physician_id
          WHERE $8 AND d.physician_id=$1 AND d.withdrawn_at IS NULL AND coalesce(r.state,'not_started')<>'approved'
        UNION ALL
        SELECT 'correction',c.id,c.patient_id,'Filing correction',coalesce(w.state,'open'),w.due_on,NULL::text,NULL::text,NULL::uuid,true,NULL::uuid,true,c.physician_id,c.physician_id
          FROM public.document_filing_corrections c JOIN public.patients p ON p.id=c.patient_id AND p.physician_id=c.physician_id AND p.archived_at IS NULL
          LEFT JOIN public.filing_resolution_work w ON w.id=c.id AND w.physician_id=c.physician_id WHERE $8 AND c.physician_id=$1 AND coalesce(w.state,'open')='open'
        UNION ALL
        SELECT 'care',c.id,c.patient_id,CASE WHEN public.care_case_withdrawn(c.id) THEN 'Workspace with unavailable source' ELSE c.title END,c.state,due.next_due,NULL::text,NULL::text,NULL::uuid,true,NULL::uuid,(due.next_due<=public.clinic_today() OR public.care_case_withdrawn(c.id)),c.physician_id,c.physician_id
          FROM public.care_cases c JOIN public.patients p ON p.id=c.patient_id AND p.physician_id=c.physician_id AND p.archived_at IS NULL
          CROSS JOIN LATERAL (SELECT least(c.due_on,min((i->>'dueOn')::date),CASE WHEN c.kind='eap' AND c.payload#>>'{eap,status}'='approved' THEN (c.payload#>>'{eap,renewOn}')::date END) AS next_due
            FROM jsonb_array_elements(c.payload->'items') i WHERE i->>'decision' IN ('pending','accept')) due
          WHERE $8 AND c.physician_id=$1 AND c.state='open'
        UNION ALL
        SELECT 'practice',w.id,w.patient_id,w.title,w.state,least(w.due_on,(w.disposition->>'followUpOn')::date),NULL::text,NULL::text,NULL::uuid,true,NULL::uuid,
          (w.state='submitted' OR least(w.due_on,(w.disposition->>'followUpOn')::date)<=public.clinic_today()),w.physician_id,coalesce(w.assignee_id,w.physician_id)
          FROM public.practice_work_items w JOIN public.patients p ON p.id=w.patient_id AND p.physician_id=w.physician_id
          WHERE $8 AND w.physician_id=$1 AND p.archived_at IS NULL AND w.state NOT IN ('closed','cancelled')
        UNION ALL
        SELECT 'note',n.id,n.patient_id,'Unfinished note',n.status,(n.created_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date,NULL::text,n.updated_at::text,NULL::uuid,true,NULL::uuid,true,n.physician_id,n.physician_id
          FROM public.patient_notes n LEFT JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=n.physician_id
          WHERE $8 AND n.physician_id=$1 AND n.status IN ('draft','transcript_pending','soap_pending') AND (n.patient_id IS NULL OR (p.id IS NOT NULL AND p.archived_at IS NULL))
        UNION ALL
        SELECT 'workbench',w.id,w.patient_id,CASE WHEN public.workbench_available(w.id) THEN w.title ELSE 'Workbench with unavailable source' END,
          CASE WHEN status.stale THEN 'needs_attention' ELSE 'awaiting-review' END,NULL::date,w.version::text,NULL::text,NULL::uuid,true,NULL::uuid,true,w.physician_id,w.physician_id
          FROM public.clinical_workbenches w JOIN public.patients p ON p.id=w.patient_id AND p.physician_id=w.physician_id AND p.archived_at IS NULL
          CROSS JOIN LATERAL (SELECT NOT public.workbench_available(w.id) OR EXISTS(SELECT 1 FROM jsonb_array_elements(w.source_stamps) s WHERE s->>'stamp' IS DISTINCT FROM public.care_source_stamp(s->>'kind',(s->>'id')::uuid)) AS stale) status
          WHERE $8 AND w.physician_id=$1 AND (status.stale OR jsonb_array_length(w.payload->'documents')=0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(w.payload->'documents') d WHERE w.approvals->>(d->>'id') IS DISTINCT FROM w.prepared->(d->>'id')->>'hash' OR w.approvals->>(d->>'id') IS NULL))
        UNION ALL
        SELECT 'workbench_consult',c.id,NULL::uuid,'Selected consultation packet',CASE WHEN EXISTS(SELECT 1 FROM public.workbench_comments m WHERE m.consult_id=c.id AND m.actor_id<>$1) THEN 'needs_attention' ELSE 'awaiting-review' END,
          (c.expires_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date,NULL::text,NULL::text,NULL::uuid,c.physician_id=$1,NULL::uuid,true,c.physician_id,c.recipient_id
          FROM public.workbench_consults c
          WHERE $8 AND (c.physician_id=$1 OR c.recipient_id=$1) AND NOT c.revoked AND c.expires_at>now() AND public.workbench_consult_access(c.id)
          AND (c.physician_id<>$1 OR c.workbench_version=(SELECT version FROM public.clinical_workbenches WHERE id=c.workbench_id))
      ), enriched AS (
        SELECT i.*,least(i.due_date,CASE WHEN t.status NOT IN ('completed','cancelled') THEN t.due_date END) AS effective_due,l.id AS link_id,l.task_id AS linked_task_id,l.source_stamp IS DISTINCT FROM i.source_stamp AND l.id IS NOT NULL AS source_changed,
          (linked_handoff.state IN ('needs_attention','submitted') OR linked_handoff.source_updated_at<>t.updated_at) AS linked_attention,
          (c.physician_id IS NOT NULL AND public.clinic_today() BETWEEN c.starts_on AND c.ends_on) AS needs_coverage,c.backup_id,
          p.first_name,p.last_name
        FROM items i LEFT JOIN public.clinic_action_links l ON l.physician_id=$1 AND l.source_kind=i.kind AND l.source_id=i.id
        LEFT JOIN public.tasks t ON t.id=l.task_id AND t.physician_id=$1
        LEFT JOIN public.task_handoffs linked_handoff ON linked_handoff.task_id=t.id AND linked_handoff.state NOT IN ('accepted','cancelled')
        LEFT JOIN public.clinic_work_coverage c ON c.enabled AND c.physician_id=coalesce(linked_handoff.assignee_id,i.assigned_id) AND private.is_practice_member(c.backup_id,c.practice_id)
        LEFT JOIN public.patients p ON p.id=i.patient_id AND p.physician_id=$1
      ), ranked AS (
        SELECT *,
          (kind IN ('result','referral') AND is_owner AND linked_task_id IS NULL
            AND state NOT IN ('completed','cancelled','communicated')) AS followup_gap,
          CASE WHEN NOT $9::boolean THEN 0
               WHEN effective_due<public.clinic_today() THEN 0
               WHEN source_changed OR needs_attention OR linked_attention OR needs_coverage THEN 1
               WHEN kind IN ('expected','document') OR (kind IN ('result','referral') AND linked_task_id IS NULL) THEN 2
               ELSE 3 END AS work_rank
        FROM enriched
      ) SELECT *,effective_due::text AS due_date,(effective_due<public.clinic_today()) AS overdue,
        coalesce(effective_due,'9999-12-31'::date)::text AS cursor_due FROM ranked
      WHERE ($2::text IS NULL OR kind=$2) AND (NOT $3 OR effective_due<public.clinic_today())
        AND (NOT $8 OR $2='task' OR kind<>'task' OR NOT EXISTS(SELECT 1 FROM public.clinic_action_links l JOIN items s ON s.kind=l.source_kind AND s.id=l.source_id WHERE l.physician_id=$1 AND l.task_id=ranked.id))
        AND (NOT $4 OR needs_attention OR linked_attention OR needs_coverage OR source_changed)
        AND (NOT $10::boolean OR followup_gap)
        AND ($5::date IS NULL OR (work_rank,coalesce(effective_due,'9999-12-31'::date),kind,id)>($11::int,$5::date,$6::text,$7::uuid))
      ORDER BY work_rank,coalesce(effective_due,'9999-12-31'::date),kind,id LIMIT 21`,
        [actor.userId,body.kind ?? null,body.overdueOnly,body.attentionOnly,body.cursor?.due ?? null,
          body.cursor?.kind ?? null,body.cursor?.id ?? null,body.daily,body.prioritize,body.gapsOnly,body.cursor?.rank ?? 0])).rows;
      const last=rows[19];
      return {items:rows.slice(0,20),nextCursor:rows.length>20?{due:last!.cursor_due,kind:last!.kind,id:last!.id,
        ...(body.prioritize?{rank:last!.work_rank}:{})}:null};
    });
  }
  if(action==='clear-coverage') {
    const body=parse(z.object({version:z.number().int().positive(),mutationId:id,confirmed:z.literal(true)}).strict(),raw);
    return withActor(actor,async tx=>{
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:actor.userId,role:'authenticated'})]);
      await writing(tx);await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`coverage:${actor.userId}`]);
      const prior=(await tx.query('SELECT * FROM public.clinic_work_coverage WHERE physician_id=$1 FOR UPDATE',[actor.userId])).rows[0],hash=digest({action,...body});
      if(prior?.mutation_id===body.mutationId&&prior.mutation_hash===hash)return {cleared:true};
      if(!prior||prior.version!==body.version)throw new WorkflowError(409,'Coverage changed. Reload before saving.');
      await tx.query("UPDATE public.clinic_work_coverage SET enabled=false,response='cancelled',version=version+1,mutation_id=$2,mutation_hash=$3 WHERE physician_id=$1",[actor.userId,body.mutationId,hash]);
      return {cleared:true};
    });
  }
  if(action==='save-coverage') {
    const body=parse(z.object({practiceId:id,backupId:id,startsOn:day,endsOn:day,version:z.number().int().nonnegative(),mutationId:id,confirmed:z.literal(true)}).strict(),raw);
    if(body.endsOn<body.startsOn)throw new WorkflowError(400,'Coverage ends before it starts.');
    return withActor(actor,async tx=>{
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:actor.userId,role:'authenticated'})]);
      await writing(tx);await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`coverage:${actor.userId}`]);
      const prior=(await tx.query('SELECT * FROM public.clinic_work_coverage WHERE physician_id=$1 FOR UPDATE',[actor.userId])).rows[0],hash=digest(body);
      if(prior?.mutation_id===body.mutationId){if(prior.mutation_hash!==hash)throw new WorkflowError(409,'This retry ID names different content.');return {saved:true};}
      if((prior?.version ?? 0)!==body.version)throw new WorkflowError(409,'Coverage changed. Reload before saving.');
      await tx.query(`INSERT INTO public.clinic_work_coverage(physician_id,practice_id,backup_id,starts_on,ends_on,version,mutation_id,mutation_hash,response)
        VALUES($1,$2,$3,$4,$5,1,$6,$7,'requested') ON CONFLICT(physician_id) DO UPDATE SET enabled=true,response='requested',practice_id=$2,backup_id=$3,starts_on=$4,ends_on=$5,version=clinic_work_coverage.version+1,mutation_id=$6,mutation_hash=$7`,[actor.userId,body.practiceId,body.backupId,body.startsOn,body.endsOn,body.mutationId,hash]);
      return {saved:true};
    });
  }
  if(action==='link-task'||action==='refresh-link') {
    const body=parse(z.object({id,patientId:id,kind:z.enum(['result','referral']),sourceId:id,sourceStamp:z.string().min(1).max(100),title:z.string().trim().min(1).max(180),instructions:z.string().max(3000),dueDate:day.nullable(),confirmed:z.literal(true)}).strict(),raw);
    return withActor(actor,async tx=>{
      await chart(tx,actor,body.patientId);await writing(tx);
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`inbox-task:${actor.userId}:${body.kind}:${body.sourceId}`]);
      const source=body.kind==='result'?(await tx.query("SELECT public.clinic_result_source_stamp(id) AS stamp FROM public.result_followthrough WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND (state<>'completed' OR $4) FOR SHARE",[body.sourceId,body.patientId,actor.userId,action==='refresh-link'])).rows[0]
        :(await tx.query("SELECT updated_at::text AS stamp FROM public.referrals WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND ((status<>'cancelled' AND acknowledged_at IS NULL) OR $4) FOR SHARE",[body.sourceId,body.patientId,actor.userId,action==='refresh-link'])).rows[0];
      if(!source || source.stamp!==body.sourceStamp)throw new WorkflowError(409,'The source changed. Reload and review it before creating or refreshing a task.');
      const prior=(await tx.query('SELECT * FROM public.clinic_action_links WHERE physician_id=$1 AND source_kind=$2 AND source_id=$3 FOR UPDATE',[actor.userId,body.kind,body.sourceId])).rows[0];
      const hash=digest({action,body});
      if(prior?.request_hash===hash)return {taskId:prior.task_id};
      if(action==='link-task' && prior)throw new WorkflowError(409,'This source already has a linked task. Open that task instead.');
      if(action==='refresh-link' && (!prior || prior.id!==body.id))throw new WorkflowError(409,'Linked task changed. Reload before continuing.');
      if(prior) {
        // Refreshing instructions does not complete the task or silently re-share it.
        await tx.query("UPDATE public.tasks SET title=$3,description=$4,updated_at=clock_timestamp() WHERE id=$1 AND physician_id=$2",[prior.task_id,actor.userId,body.title,body.instructions]);
        await tx.query('UPDATE public.clinic_action_links SET source_stamp=$3,request_hash=$4 WHERE id=$1 AND physician_id=$2',[prior.id,actor.userId,body.sourceStamp,hash]);
      } else {
        await tx.query(`INSERT INTO public.tasks(id,physician_id,patient_id,title,description,due_date,task_type,status) VALUES($1,$2,$3,$4,$5,$6,'general','pending')`,[body.id,actor.userId,body.patientId,body.title,body.instructions,body.dueDate]);
        await tx.query(`INSERT INTO public.clinic_action_links(id,physician_id,patient_id,source_kind,source_id,source_stamp,task_id,request_hash) VALUES($1,$2,$3,$4,$5,$6,$1,$7)`,[body.id,actor.userId,body.patientId,body.kind,body.sourceId,body.sourceStamp,hash]);
      }
      await audit(tx,actor,body.patientId,'clinic_action_linked',body.id,{kind:body.kind,operation:action});
      return {taskId:prior?.task_id ?? body.id};
    });
  }
  throw new WorkflowError(400,'Unknown clinic inbox action.');
}
