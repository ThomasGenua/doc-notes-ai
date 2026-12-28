import { z } from 'zod';
import { chart, id, parse, WorkflowError, type Tx } from './shared.js';
import type { Actor } from '../../db.js';

const request = z
  .object({ patientId: id, years: z.union([z.literal(1), z.literal(3), z.literal(5)]) })
  .strict();
const decision = request.extend({
  event: z.string().regex(/^[1-9][0-9]{0,17}$/),
  generation: id,
  confirmed: z.literal(true),
});

// No search is created here. Changes stay local, and acknowledgements never
// mark a publication read on another chart or in the personal research inbox.
export async function chartReview(tx: Tx, actor: Actor, action: string, raw: unknown) {
  const update = action === 'review-citation' ? parse(decision, raw) : null;
  const target = update ?? parse(request, raw);
  const { patientId, years } = target;
  await chart(tx, actor, patientId);
  const args = [actor.userId, patientId];
  const scope = [...args, years];
  if (update) {
    const saved = await tx.query(
      `INSERT INTO private.chart_evidence_reviews(physician_id,patient_id,generation,event_seq)
   SELECT l.physician_id,l.patient_id,l.generation,e.seq FROM private.patient_watches l
   JOIN private.research_watch_events e ON e.generation=l.generation AND e.detected_at>=l.since
   WHERE l.physician_id=$1 AND l.patient_id=$2 AND l.generation=$3 AND e.seq=$4
   ON CONFLICT DO NOTHING`,
      [...args, update.generation, update.event],
    );
    if (!saved.rowCount) throw new WorkflowError(409, 'Refresh this chart before reviewing the publication.');
  }
  const visits = (
    await tx.query(
      `SELECT n.id,n.signed_at AS at,n.chief_complaint AS label,n.diagnosis,
   (SELECT count(*)::int FROM public.note_addenda a WHERE a.note_id=n.id AND a.physician_id=$1) AS addenda,
   count(*) OVER()::int AS total
   FROM public.patient_notes n WHERE n.physician_id=$1 AND n.patient_id=$2 AND signed_at IS NOT NULL AND
    (signed_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date BETWEEN
      (public.clinic_today()-make_interval(years=>$3::int))::date AND public.clinic_today()
   ORDER BY signed_at DESC,n.id LIMIT 101`,
      scope,
    )
  ).rows;
  const labs = (
    await tx.query(
      `WITH readings AS (
   SELECT test_name,unit,test_date,value,is_abnormal,created_at,id FROM public.lab_results
   WHERE physician_id=$1 AND patient_id=$2 AND test_date BETWEEN (public.clinic_today()-make_interval(years=>$3::int))::date
   AND public.clinic_today() AND value IS NOT NULL AND unit IS NOT NULL AND btrim(unit)<>''
   ), ranked AS (
    SELECT *,row_number() OVER w AS pos, count(*) OVER w AS n,
     last_value(value) OVER w AS baseline,last_value(test_date) OVER w AS first_day
     FROM readings WINDOW w AS (PARTITION BY test_name,unit ORDER BY test_date DESC,created_at DESC,id
      ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
   ) SELECT test_name AS name,unit,value::text AS latest,baseline::text AS baseline,
       first_day AS "firstDay",test_date AS "lastDay",is_abnormal AS flagged,n::int AS samples
    FROM ranked WHERE pos=1 AND n>=2 ORDER BY is_abnormal DESC NULLS LAST,test_date DESC,test_name,unit LIMIT 51`,
      scope,
    )
  ).rows;
  const updates = (
    await tx.query(
      `SELECT e.seq::text AS id,e.kind,e.title,e.notices,e.pmid,e.detected_at AS at,l.generation,q.name
  FROM private.patient_watches l JOIN private.research_watches w ON w.generation=l.generation AND w.physician_id=l.physician_id
  JOIN public.practice_work_configs q ON q.id=w.question_id AND q.physician_id=w.physician_id
  JOIN private.research_watch_events e ON e.generation=l.generation AND e.detected_at>=l.since
  WHERE l.physician_id=$1 AND l.patient_id=$2 AND NOT EXISTS(SELECT FROM private.chart_evidence_reviews v
    WHERE v.patient_id=$2 AND v.physician_id=$1 AND v.event_seq=e.seq)
  ORDER BY (e.kind='notice') DESC,e.detected_at DESC,e.seq DESC LIMIT 31`,
      args,
    )
  ).rows;
  return {
    visits: visits.slice(0, 100),
    total: visits[0]?.total ?? 0,
    labs: labs.slice(0, 50),
    updates: updates.slice(0, 30),
    partial: visits.length > 100 || labs.length > 50 || updates.length > 30,
  };
}

export async function workload(tx: Tx, actor: Actor, raw: unknown) {
  const { days } = parse(
    z.object({ days: z.union([z.literal(30), z.literal(90), z.literal(365)]) }).strict(),
    raw,
  );
  const args = [actor.userId, days];
  const totals = (
    await tx.query(
      `WITH signed AS (
   SELECT n.id, n.signed_at AT TIME ZONE current_setting('app.clinic_time_zone') AS local_time,
    (SELECT duration_ms FROM public.pilot_metric_events m WHERE m.note_id=n.id AND m.physician_id=$1
      AND event='note_approved' ORDER BY created_at,m.id LIMIT 1) AS duration
    FROM public.patient_notes n WHERE physician_id=$1 AND signed_at IS NOT NULL
    AND (signed_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date BETWEEN public.clinic_today()-($2::int-1) AND public.clinic_today()
   )
   SELECT count(*)::int AS signed,count(duration)::int AS measured,coalesce(sum(duration),0)::float8 AS "totalMs",
   count(*) FILTER(WHERE extract(isodow FROM local_time)>=6 OR local_time::time<'08:00' OR local_time::time>='18:00')::int AS "afterHours",
   current_setting('app.clinic_time_zone') AS zone,
   (SELECT count(*)::int FROM public.tasks t WHERE t.physician_id=$1 AND t.due_date<public.clinic_today()
    AND t.status NOT IN ('completed','cancelled')) AS overdue,
   (SELECT count(*)::int FROM public.patient_notes n WHERE n.physician_id=$1 AND n.signed_at IS NULL) AS unsigned
   FROM signed`,
      args,
    )
  ).rows[0]!;
  const referrals = (
    await tx.query(
      `WITH sent AS (
  SELECT r.specialty,r.specialist_name,r.sent_at,r.report_received_at,r.acknowledged_at,
   (r.sent_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date AS day
  FROM public.referrals r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id AND p.archived_at IS NULL
  WHERE r.physician_id=$1 AND r.sent_at IS NOT NULL AND r.status IS DISTINCT FROM 'cancelled'
 )
 SELECT specialty,specialist_name AS destination,count(*)::int AS sent,
 count(*) FILTER(WHERE report_received_at IS NULL)::int AS outstanding,
 count(*) FILTER(WHERE report_received_at IS NOT NULL AND acknowledged_at IS NULL)::int AS "unreviewed",
 min(day) FILTER(WHERE report_received_at IS NULL) AS oldest,
 round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM report_received_at-sent_at)/86400)
 FILTER(WHERE report_received_at>=sent_at))::numeric,1)::float8 AS median
 FROM sent WHERE day BETWEEN public.clinic_today()-($2::int-1) AND public.clinic_today()
 GROUP BY specialty,specialist_name ORDER BY outstanding DESC,oldest,specialty,specialist_name LIMIT 101`,
      args,
    )
  ).rows;
  return { ...totals, referrals: referrals.slice(0, 100), partial: referrals.length > 100 };
}
