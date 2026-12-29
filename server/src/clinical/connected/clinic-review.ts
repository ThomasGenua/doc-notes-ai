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
  assessment: z
    .object({
      decisionId: id,
      version: z.int().positive(),
      applicability: z.string().trim().min(3).max(1200),
      limitations: z.string().trim().min(3).max(1200),
      disposition: z.enum(['revisit', 'unchanged', 'uncertain']),
    })
    .strict()
    .optional(),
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
    const a = update.assessment;
    if (
      a &&
      !(
        await tx.query(
          "SELECT FROM public.care_cases WHERE physician_id=$1 AND patient_id=$2 AND kind='decision' AND id=$3 AND version=$4 FOR SHARE",
          [...args, a.decisionId, a.version],
        )
      ).rowCount
    )
      throw new WorkflowError(409, 'Review the current version of the decision on this chart.');
    const saved = await tx.query(
      `INSERT INTO private.chart_evidence_reviews(physician_id,patient_id,generation,event_seq,decision_id,decision_version,applicability,limitations,disposition)
   SELECT l.physician_id,l.patient_id,l.generation,e.seq,$5,$6,$7,$8,$9 FROM private.patient_watches l
   JOIN private.research_watch_events e ON e.generation=l.generation AND e.detected_at>=l.since
   WHERE l.physician_id=$1 AND l.patient_id=$2 AND l.generation=$3 AND e.seq=$4
   ON CONFLICT DO NOTHING`,
      [
        ...args,
        update.generation,
        update.event,
        a?.decisionId ?? null,
        a?.version ?? null,
        a?.applicability ?? null,
        a?.limitations ?? null,
        a?.disposition ?? null,
      ],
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
  const medicationChanges = (
    await tx.query(
      `WITH history AS (
 SELECT id,medication_name AS name,dosage,frequency,status,created_at,
 lag(id) OVER w AS prior,lag(dosage) OVER w AS dose,lag(frequency) OVER w AS freq,
 lag(status) OVER w AS previous,lag(created_at) OVER w AS earlier
 FROM public.prescriptions WHERE physician_id=$1 AND patient_id=$2
 AND created_at BETWEEN now()-make_interval(years=>$3::int) AND now()
 WINDOW w AS (PARTITION BY lower(trim(medication_name)) ORDER BY created_at,id))
 SELECT id,prior,name,created_at AS at,earlier,dosage,frequency,status,dose,freq,previous
 FROM history WHERE prior IS NOT NULL AND (dosage,frequency,status) IS DISTINCT FROM (dose,freq,previous)
 ORDER BY created_at DESC,id LIMIT 51`,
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
     last_value(id) OVER w AS original,count(*) FILTER(WHERE is_abnormal) OVER w AS flags,
     last_value(value) OVER w AS baseline,last_value(test_date) OVER w AS first_day
     FROM readings WINDOW w AS (PARTITION BY test_name,unit ORDER BY test_date DESC,created_at DESC,id
      ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
   ) SELECT id,original,flags::int AS flags,test_name AS name,unit,value::text AS latest,baseline::text AS baseline,
       first_day AS "firstDay",test_date AS "lastDay",is_abnormal AS flagged,n::int AS samples
    FROM ranked WHERE pos=1 AND n>=2 ORDER BY is_abnormal DESC NULLS LAST,test_date DESC,test_name,unit LIMIT 51`,
      scope,
    )
  ).rows;
  const updates = (
    await tx.query(
      `SELECT e.seq::text AS id,e.kind,e.title,e.notices,e.pmid,e.detected_at AS at,l.generation,q.name,
    ARRAY(SELECT DISTINCT c.title FROM private.chart_evidence_reviews r
     JOIN private.research_watch_events prior ON prior.seq=r.event_seq AND prior.generation=r.generation
     JOIN public.care_cases c ON c.id=r.decision_id AND c.physician_id=r.physician_id AND c.patient_id=r.patient_id AND c.kind='decision'
     WHERE r.physician_id=$1 AND r.patient_id=$2 AND prior.pmid=e.pmid AND prior.seq<e.seq
     ORDER BY c.title LIMIT 10) AS "priorDecisions"
  FROM private.patient_watches l JOIN private.research_watches w ON w.generation=l.generation AND w.physician_id=l.physician_id
  JOIN public.practice_work_configs q ON q.id=w.question_id AND q.physician_id=w.physician_id
  JOIN private.research_watch_events e ON e.generation=l.generation AND e.detected_at>=l.since
  WHERE l.physician_id=$1 AND l.patient_id=$2 AND NOT EXISTS(SELECT FROM private.chart_evidence_reviews v
    WHERE v.patient_id=$2 AND v.physician_id=$1 AND v.event_seq=e.seq)
  ORDER BY (e.kind='notice') DESC,e.detected_at DESC,e.seq DESC LIMIT 31`,
      args,
    )
  ).rows;
  const decisions = (
    await tx.query(
      `SELECT id,version,title,state,due_on AS due,payload->'decisionMemory'->>'choice' AS choice,
   payload->'decisionMemory'->>'revisitWhen' AS criteria,updated_at AS at
   FROM public.care_cases WHERE patient_id=$2 AND physician_id=$1 AND kind='decision'
   ORDER BY (state='open') DESC, updated_at DESC,id LIMIT 51`,
      args,
    )
  ).rows;
  const assessments = (
    await tx.query(
      `SELECT e.pmid,e.title AS publication,c.title AS decision,
    r.applicability,r.limitations,r.disposition,r.reviewed_at AS at,c.version<>r.decision_version AS changed
    FROM private.chart_evidence_reviews r JOIN private.research_watch_events e ON e.seq=r.event_seq AND e.generation=r.generation
    JOIN public.care_cases c ON c.id=r.decision_id AND c.physician_id=r.physician_id AND c.patient_id=r.patient_id
    WHERE r.physician_id=$1 AND r.patient_id=$2 ORDER BY r.reviewed_at DESC,r.event_seq DESC LIMIT 51`,
      args,
    )
  ).rows;
  return {
    decisions: decisions.slice(0, 50),
    assessments: assessments.slice(0, 50),
    visits: visits.slice(0, 100),
    total: visits[0]?.total ?? 0,
    medicationChanges:medicationChanges.slice(0,50),
    labs: labs.slice(0, 50),
    updates: updates.slice(0, 30),
    partial:
      assessments.length > 50 ||
      decisions.length > 50 ||
      visits.length > 100 ||
      labs.length > 50 || medicationChanges.length>50 ||
      updates.length > 30,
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
  SELECT r.specialty,r.specialist_name,r.sent_at,c.requirements,c.last_verified_on,r.report_received_at,r.acknowledged_at,
   (r.sent_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date AS day
  FROM public.referrals r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id AND p.archived_at IS NULL
  LEFT JOIN public.referral_contacts c ON c.id=r.contact_id AND c.physician_id=$1 AND c.status='active'
  WHERE r.physician_id=$1 AND NOT EXISTS(SELECT FROM public.consent_directives d WHERE d.physician_id=$1 AND d.patient_id=p.id AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))
  AND r.sent_at IS NOT NULL AND r.status IS DISTINCT FROM 'cancelled'
 )
 SELECT specialty,specialist_name AS destination,
 array_agg(DISTINCT requirements) FILTER(WHERE nullif(trim(requirements),'') IS NOT NULL) AS requirements,
 min(last_verified_on) AS verified,count(*)::int AS sent,
 count(*) FILTER(WHERE report_received_at>=sent_at)::int AS returned,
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
