import { z } from 'zod';
import { withActor,type Actor } from '../../db.js';
import { id,parse,WorkflowError } from './shared.js';
export async function coverageAction(actor:Actor,action:string,raw:unknown) {
  if(!['list','respond','checklist'].includes(action))throw new WorkflowError(400,'Unknown coverage action.');
  const body=action==='respond'?parse(z.object({ownerId:id,version:z.number().int().positive(),decision:z.enum(['accepted','declined']),mutationId:id,confirmed:z.literal(true)}).strict(),raw)
    :parse(z.object({cursor:id.optional()}).strict(),raw);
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
    const rows=(await tx.query(`SELECT t.id,t.title,t.due_date::text,h.id AS handoff_id,
      (h.assignee_id=$3 AND h.practice_id=$4 AND h.state IN ('assigned','acknowledged','needs_attention','submitted')
        AND h.source_updated_at=t.updated_at AND public.clinic_link_current(t.id)) IS TRUE AS assigned_to_backup
      FROM public.tasks t LEFT JOIN public.patients p ON p.id=t.patient_id LEFT JOIN public.task_handoffs h ON h.task_id=t.id
      WHERE t.physician_id=$1 AND t.status NOT IN ('completed','cancelled') AND (t.patient_id IS NULL OR (p.physician_id=$1 AND p.archived_at IS NULL))
      AND ($2::uuid IS NULL OR t.id>$2) ORDER BY t.id LIMIT 21`,[actor.userId,body.cursor??null,coverage?.backup_id??null,coverage?.practice_id??null])).rows;
    return {coverage,items:rows.slice(0,20),nextCursor:rows.length>20?rows[19].id:null};
  });
}
