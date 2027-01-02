import type { Executor } from '../../db.js';

// A continuous appointment to the current clinic and a separate, named opt-in
// are required. Neither safety coverage nor monthly analytics count as consent.
const cohort = `members AS MATERIALIZED (
 SELECT m.user_id AS clinician,coalesce(nullif(f.full_name,''),u.email) AS name,s.physician_id IS NOT NULL AS sharing
 FROM public.practice_members m JOIN public.users u ON u.id=m.user_id AND u.is_active
 JOIN LATERAL private.preferred_practice(m.user_id) current_clinic ON current_clinic.id=m.practice_id
 LEFT JOIN public.profiles f ON f.user_id=m.user_id
 LEFT JOIN private.clinic_review_sharing s ON s.practice_id=m.practice_id AND s.physician_id=m.user_id
   AND s.joined_at=m.joined_at AND s.scope=$4
 WHERE m.practice_id=$1 AND m.is_active AND m.role IN ('owner','admin','provider')
   AND (m.user_id=$2 OR ($3::boolean AND s.physician_id IS NOT NULL))
), active AS MATERIALIZED (
 SELECT p.id,p.physician_id FROM public.patients p JOIN members m ON m.clinician=p.physician_id
 WHERE p.archived_at IS NULL AND NOT EXISTS (SELECT FROM public.consent_directives d WHERE d.patient_id=p.id
 AND d.physician_id=p.physician_id AND d.effective_on<=public.clinic_today()
 AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))
)`;

export type TeamScope = { practice: string; user: string; owner: boolean };

// Full service weeks, independent of pagination in the interactive visit list.
// Suppress ambiguous balances before summing and never value a missing code.
export async function weeklyRecovery(tx: Executor, scope: TeamScope, weeks: number, through?: string) {
  const { rows } = await tx.query(
    `WITH ${cohort}, bounds AS (
 SELECT least(coalesce($6::date,public.clinic_today()), public.clinic_today()) AS finish
 ), span AS (
 SELECT finish,date_trunc('week',finish::timestamp)::date - 7*($5::int-1) AS start FROM bounds
 ), visits AS (
 SELECT n.id,n.physician_id,n.signed_at IS NOT NULL AS signed,
 (coalesce(a.scheduled_at,n.created_at) AT TIME ZONE 'America/Toronto')::date AS day
 FROM public.patient_notes n JOIN active p ON p.id=n.patient_id AND p.physician_id=n.physician_id
 LEFT JOIN public.appointments a ON a.id=n.appointment_id AND a.patient_id=p.id AND a.physician_id=p.physician_id
 UNION ALL
 SELECT NULL,a.physician_id,false,(a.scheduled_at AT TIME ZONE 'America/Toronto')::date
 FROM public.appointments a JOIN active p ON p.id=a.patient_id AND p.physician_id=a.physician_id
 WHERE a.status='completed' AND NOT EXISTS(SELECT FROM public.patient_notes n WHERE n.physician_id=a.physician_id
 AND n.patient_id=a.patient_id AND (n.appointment_id=a.id OR n.id=a.documenting_note_id))
 ), cases AS (
 SELECT v.*,date_trunc('week',v.day::timestamp)::date AS week,
 l.copies>1 OR (l.id IS NOT NULL AND x.id IS NOT NULL) OR (l.id IS NOT NULL AND o.claim_id IS NULL) AS conflict,
 x.id IS NULL AND l.id IS NULL AS missing,
 coalesce(x.stage,l.status) AS stage,
 CASE WHEN x.kind='claim' AND x.packet->>'model'<>'shadow' THEN (x.packet->>'amount')::int
      WHEN x.id IS NULL THEN o.total_cents END AS amount,
 coalesce(x.paid_cents,o.paid_cents,0) AS paid,c.baseline,
 x.kind='claim' AND x.packet->>'model'<>'shadow' AS partner
 FROM visits v CROSS JOIN span
 LEFT JOIN LATERAL (SELECT a.id,a.kind,a.stage,a.packet,a.paid_cents FROM private.visit_accounts a
   WHERE a.note_id=v.id AND a.physician_id=v.physician_id AND a.practice_id=$1
   ORDER BY a.created_at DESC,a.id DESC LIMIT 1) x ON true
 LEFT JOIN LATERAL (SELECT b.id,b.status,count(*) OVER() AS copies FROM public.ohip_claims b
   WHERE b.note_id=v.id AND b.physician_id=v.physician_id ORDER BY b.created_at DESC,b.id DESC LIMIT 1) l ON true
 LEFT JOIN private.ohip_reviews o ON o.claim_id=l.id AND o.physician_id=v.physician_id AND o.practice_id=$1
 LEFT JOIN private.recovery_cases c ON c.note_id=v.id AND c.physician_id=v.physician_id AND c.practice_id=$1
 WHERE v.day BETWEEN span.start AND span.finish
 ), totals AS (
 SELECT week,count(*)::int AS visits,count(*) FILTER (WHERE NOT signed)::int AS unsigned,
 count(*) FILTER (WHERE signed AND missing)::int AS missing,
 count(*) FILTER (WHERE conflict)::int AS conflicts,
 count(*) FILTER (WHERE conflict IS NOT TRUE AND stage='rejected' AND amount IS NOT NULL)::int AS rejected,
 sum(greatest(0,amount-paid)) FILTER(WHERE signed AND conflict IS NOT TRUE AND amount IS NOT NULL) AS outstanding,
 sum(greatest(0,least(amount,paid)-baseline)) FILTER(WHERE signed AND conflict IS NOT TRUE
   AND baseline IS NOT NULL AND amount IS NOT NULL AND (partner IS NOT TRUE OR stage IN ('adjusted','paid'))) AS recovered,
 count(*) FILTER(WHERE partner AND conflict IS NOT TRUE)::int AS submissions
 FROM cases GROUP BY week
 )
 SELECT d::date::text AS start,least(d::date+6,finish)::text AS finish,coalesce(t.visits,0) AS visits,
 coalesce(t.unsigned,0) AS unsigned,coalesce(t.missing,0) AS missing,coalesce(t.conflicts,0) AS conflicts,
 coalesce(t.rejected,0) AS rejected,coalesce(t.outstanding,0)::float8 AS outstanding,
 coalesce(t.recovered,0)::float8 AS recovered,coalesce(t.submissions,0) AS submissions,
 (SELECT count(*)::int FROM members) AS clinicians
 FROM span CROSS JOIN LATERAL generate_series(start::timestamp,finish::timestamp,'7 days') d
 LEFT JOIN totals t ON t.week=d::date ORDER BY d DESC`,
    [scope.practice, scope.user, scope.owner, 'weekly', weeks, through ?? null],
  );
  return rows;
}

export async function capacity(tx: Executor, scope: TeamScope) {
  const args = [scope.practice, scope.user, scope.owner, 'capacity'];
  const { rows } = await tx.query(
    `WITH ${cohort}, tasks AS (
 SELECT t.id,t.physician_id,t.due_date,t.created_at,h.assignee_id,h.state,h.updated_at
 FROM public.tasks t JOIN members m ON m.clinician=t.physician_id
 LEFT JOIN public.task_handoffs h ON h.task_id=t.id AND h.physician_id=t.physician_id AND h.practice_id=$1
 WHERE t.status NOT IN ('cancelled','completed') AND (t.patient_id IS NULL OR EXISTS(
 SELECT FROM active p WHERE p.id=t.patient_id AND p.physician_id=t.physician_id))
 )
 SELECT m.clinician=$2 AS mine,m.name,
 count(t.id)::int AS open,count(t.id) FILTER(WHERE t.due_date<public.clinic_today())::int AS late,
 count(t.id) FILTER(WHERE t.state='assigned' AND t.updated_at<now()-interval '24 hours')::int AS waiting,
 count(t.id) FILTER(WHERE t.state='needs_attention')::int AS flagged,
 count(t.id) FILTER(WHERE t.created_at<now()-interval '7 days')::int AS aging,
 (SELECT count(*)::int FROM public.result_followthrough r JOIN active p ON p.id=r.patient_id AND p.physician_id=r.physician_id
 WHERE r.physician_id=m.clinician AND r.state<>'completed' AND r.due_date<public.clinic_today()) AS followups,
 (SELECT count(*)::int FROM public.task_handoffs a WHERE a.practice_id=$1 AND a.assignee_id=m.clinician
   AND a.state IN ('assigned','acknowledged','needs_attention') AND (a.patient_id IS NULL OR EXISTS(
   SELECT FROM active p WHERE p.id=a.patient_id AND p.physician_id=a.physician_id))) AS incoming
 FROM members m LEFT JOIN tasks t ON t.physician_id=m.clinician GROUP BY m.clinician,m.name
 ORDER BY late DESC,open DESC,m.name`,
    args,
  );
  // Never send someone else's task title, patient, or handoff id to the owner.
  const own = (
    await tx.query(
      `WITH ${cohort}
 SELECT t.id,t.title,t.due_date::text AS due,h.id AS "handoffId",h.state,
 greatest(0,public.clinic_today()-t.created_at::date) AS age
 FROM public.tasks t LEFT JOIN public.task_handoffs h ON h.task_id=t.id AND h.physician_id=t.physician_id
 WHERE t.physician_id=$2 AND t.status NOT IN ('cancelled','completed')
 AND (t.patient_id IS NULL OR EXISTS(SELECT FROM active p WHERE p.id=t.patient_id AND p.physician_id=$2))
 AND (h.id IS NULL OR h.practice_id=$1)
 ORDER BY t.due_date ASC NULLS LAST,t.created_at,t.id LIMIT 31`,
      args,
    )
  ).rows;
  return { counts: rows, tasks: own.slice(0, 30), limited: own.length > 30 };
}
