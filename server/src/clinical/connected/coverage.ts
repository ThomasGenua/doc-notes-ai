import { z } from 'zod';
import { withActor,type Actor } from '../../db.js';
import { id,parse,WorkflowError } from './shared.js';
const checklistCursor=z.object({kind:z.enum(['result','referral','task']),id}).strict();
export async function coverageAction(actor:Actor,action:string,raw:unknown) {
  if(!['list','respond','checklist'].includes(action))throw new WorkflowError(400,'Unknown coverage action.');
  const body=action==='respond'?parse(z.object({ownerId:id,version:z.number().int().positive(),decision:z.enum(['accepted','declined']),mutationId:id,confirmed:z.literal(true)}).strict(),raw)
    :parse(z.object({cursor:(action==='checklist'?checklistCursor:id).optional(),overdueOnly:z.boolean().optional()}).strict(),raw);
  return withActor(actor,async tx=>{
    await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:actor.userId,role:'authenticated'})]);
    if('decision' in body)return (await tx.query('SELECT public.respond_clinic_coverage($1,$2,$3,$4) AS data',[body.ownerId,body.version,body.decision,body.mutationId])).rows[0].data;
    if(action==='list')return {items:(await tx.query(`SELECT c.physician_id,c.practice_id,c.starts_on::text,c.ends_on::text,c.version,c.response,c.enabled,p.name AS practice_name,
      public.coverage_request_identity(c.physician_id) AS owner_name,c.ends_on<public.clinic_today() AS expired FROM public.clinic_work_coverage c JOIN public.practices p ON p.id=c.practice_id
      WHERE c.backup_id=$1 AND private.is_practice_member($1,c.practice_id) AND private.is_practice_member(c.physician_id,c.practice_id)
      AND ($2::uuid IS NULL OR c.physician_id>$2) ORDER BY c.physician_id LIMIT 21`,[actor.userId,body.cursor??null])).rows};
    const coverage=(await tx.query(`SELECT c.practice_id,c.backup_id,c.version,c.response,c.enabled,c.starts_on::text,c.ends_on::text,
      (c.enabled AND c.response='accepted' AND c.ends_on>=public.clinic_today() AND public.task_handoff_eligible(c.practice_id,c.backup_id)) AS accepted
      FROM public.clinic_work_coverage c WHERE physician_id=$1`,[actor.userId])).rows[0]??null;
    const after=typeof body.cursor==='object'?body.cursor:null;
    const rows=(await tx.query(`WITH sources AS (
      SELECT 'result'::text AS kind,r.id,r.patient_id,r.title,r.due_date,NULL::uuid AS letter_id,
        public.clinic_result_source_stamp(r.id) AS source_stamp,r.state
      FROM public.result_followthrough r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id
      WHERE r.physician_id=$1 AND p.archived_at IS NULL AND r.state<>'completed'
      UNION ALL
      SELECT 'referral',r.id,r.patient_id,r.specialist_name,CASE WHEN e.state='open' THEN e.due_date ELSE NULL::date END,r.chart_letter_id,r.updated_at::text,
        CASE WHEN e.state='open' THEN 'needs_attention' WHEN r.report_received_at IS NOT NULL THEN 'awaiting-review' WHEN r.sent_at IS NOT NULL OR r.provider_confirmed_at IS NOT NULL THEN 'awaiting-report' ELSE 'not-sent' END
      FROM public.referrals r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id
      LEFT JOIN public.referral_exceptions e ON e.id=r.id AND e.physician_id=r.physician_id
      WHERE r.physician_id=$1 AND p.archived_at IS NULL AND ((r.status<>'cancelled' AND r.acknowledged_at IS NULL) OR e.state='open')
    ), work AS (
      SELECT s.*,l.id AS link_id,l.task_id AS linked_task_id,
        CASE WHEN t.status NOT IN ('completed','cancelled') THEN t.id END AS task_id,
        coalesce(s.due_date,t.due_date) AS effective_due,
        (l.id IS NOT NULL AND l.source_stamp IS DISTINCT FROM s.source_stamp) AS source_changed
      FROM sources s LEFT JOIN public.clinic_action_links l ON l.physician_id=$1 AND l.source_kind=s.kind AND l.source_id=s.id
      LEFT JOIN public.tasks t ON t.id=l.task_id AND t.physician_id=$1
      UNION ALL
      SELECT 'task',t.id,t.patient_id,t.title,t.due_date,NULL::uuid,t.updated_at::text,t.status,
        NULL::uuid,NULL::uuid,t.id,t.due_date,NOT public.clinic_link_current(t.id)
      FROM public.tasks t LEFT JOIN public.patients p ON p.id=t.patient_id
      WHERE t.physician_id=$1 AND t.status NOT IN ('completed','cancelled')
        AND (t.patient_id IS NULL OR (p.physician_id=$1 AND p.archived_at IS NULL))
        AND NOT EXISTS(SELECT 1 FROM public.clinic_action_links l JOIN sources s ON s.kind=l.source_kind AND s.id=l.source_id WHERE l.task_id=t.id AND l.physician_id=$1)
    ) SELECT w.*,w.effective_due::text AS due_date,h.id AS handoff_id,
      (w.effective_due<public.clinic_today()) IS TRUE AS overdue,
      p.first_name,p.last_name,
      (h.assignee_id=$3 AND h.practice_id=$4 AND h.state IN ('assigned','acknowledged','needs_attention','submitted')
        AND h.source_updated_at=t.updated_at AND public.clinic_link_current(t.id) AND NOT w.source_changed) IS TRUE AS assigned_to_backup
      FROM work w LEFT JOIN public.tasks t ON t.id=w.task_id AND t.physician_id=$1
      LEFT JOIN public.task_handoffs h ON h.task_id=t.id
      LEFT JOIN public.patients p ON p.id=w.patient_id AND p.physician_id=$1
      WHERE ($2::uuid IS NULL OR (w.kind,w.id)>($5::text,$2)) AND (NOT $6 OR w.effective_due<public.clinic_today())
      ORDER BY w.kind,w.id LIMIT 21`,[actor.userId,after?.id??null,coverage?.backup_id??null,coverage?.practice_id??null,after?.kind??null,body.overdueOnly??false])).rows;
    return {coverage,items:rows.slice(0,20),nextCursor:rows.length>20?{kind:rows[19].kind,id:rows[19].id}:null};
  });
}
