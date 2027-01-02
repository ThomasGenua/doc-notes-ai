import type { Actor, Executor } from '../../db.js';
import { digest, WorkflowError } from './shared.js';

type Source = {
  kind: string;
  id: string;
  label: string;
  detail: string;
  at: Date;
  due: string | null;
  pending: boolean;
  noteId: string | null;
};
export async function changeBrief(tx: Executor, actor: Actor, patientId: string, requested?: string, visit?:{at:Date;id:string},includeDetail=false) {
  const args = [actor.userId, patientId];
  const anchor =
    (
      await tx.query<{ id: string; at: Date }>(
        `SELECT id,signed_at AS at FROM public.patient_notes
   WHERE physician_id=$1 AND patient_id=$2 AND signed_at IS NOT NULL
     AND ($3::timestamptz IS NULL OR (signed_at<least(now(),$3) AND appointment_id IS DISTINCT FROM $4::uuid))
     ORDER BY signed_at DESC,id LIMIT 1`,
        [...args, visit?.at ?? null, visit?.id ?? null],
      )
    ).rows[0] ?? null;
  const sources = (
    await tx.query<Source>(
      `WITH events AS (
   SELECT 'lab' AS kind,id,test_name AS label,concat_ws(' · ',test_date,value,unit,reference_range,CASE WHEN is_abnormal THEN 'Flagged' END) AS detail,
    created_at AS at,NULL::date AS due,false AS pending,NULL::uuid AS "noteId"
   FROM public.lab_results WHERE physician_id=$1 AND patient_id=$2
   UNION ALL SELECT 'prescription',id,medication_name,concat_ws(' · ',dosage,frequency,duration,status),created_at,NULL,false,NULL
   FROM public.prescriptions WHERE physician_id=$1 AND patient_id=$2
   UNION ALL SELECT 'addendum',a.id,a.reason,a.body,a.created_at,NULL,false,a.note_id
   FROM public.note_addenda a JOIN public.patient_notes n ON n.id=a.note_id AND n.physician_id=a.physician_id
   WHERE a.physician_id=$1 AND n.patient_id=$2 AND n.signed_at IS NOT NULL
   UNION ALL SELECT 'referral',r.id,r.specialist_name,concat_ws(' · ',r.specialty,r.status,r.sent_at,r.report_received_at,e.next_action),
     greatest(r.updated_at,e.updated_at),CASE WHEN e.state='open' THEN e.due_date ELSE r.scheduled_date END,
     (r.acknowledged_at IS NULL AND r.status IS DISTINCT FROM 'cancelled') OR e.state IS NOT DISTINCT FROM 'open',NULL
   FROM public.referrals r LEFT JOIN public.referral_exceptions e ON e.id=r.id AND e.patient_id=r.patient_id AND e.physician_id=r.physician_id
   WHERE r.physician_id=$1 AND r.patient_id=$2
   UNION ALL SELECT 'investigation',id,title,concat_ws(' · ',state,requested_on,plan),updated_at,expected_on,state='awaiting',NULL
   FROM public.expected_results WHERE physician_id=$1 AND patient_id=$2
   UNION ALL SELECT 'follow-up',id,title,concat_ws(' · ',status,description),updated_at,due_date,status NOT IN ('completed','cancelled'),source_note_id
   FROM public.tasks WHERE physician_id=$1 AND patient_id=$2
   UNION ALL SELECT 'result',id,title,concat_ws(' · ',state,plan),updated_at,due_date,state<>'completed',NULL
   FROM public.result_followthrough WHERE physician_id=$1 AND patient_id=$2
 ), ranked AS (
  SELECT *,row_number() OVER(PARTITION BY pending ORDER BY CASE WHEN pending THEN due END ASC NULLS LAST,at DESC,id) AS rn
  FROM events WHERE pending OR ($3::timestamptz IS NOT NULL AND at>$3)
 ) SELECT kind,id,label,detail,at,due,pending,"noteId" FROM ranked WHERE rn<=21 ORDER BY pending DESC,rn`,
      [...args, anchor?.at ?? (visit?'-infinity':null)],
    )
  ).rows;
  const groups = [true, false].map((pending) => sources.filter((r) => r.pending === pending));
  const visible = groups.flatMap((group) => group.slice(0, 20));
  const stamp = (source: Source) => digest({ anchor, source, patientId });
  if (requested) {
    const r = visible.find((s) => stamp(s) === requested);
    if (!r) throw new WorkflowError(409, 'The source or last signed visit changed. Refresh chart history.');
    return { detail: r.detail, kind: r.kind, id: r.id, at: r.at };
  }
  return {
    anchor,
    partial: groups.some((g) => g.length > 20),
    items: visible.map((r) => ({
      kind: r.kind,
      id: r.id,
      label: r.label,
      at: r.at,
      due: r.due,
      pending: r.pending,
      noteId: r.noteId,
      ...(visit||includeDetail?{detail:r.detail}:{}),
      stamp: stamp(r),
    })),
  };
}
