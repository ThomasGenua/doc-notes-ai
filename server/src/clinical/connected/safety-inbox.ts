import {replyFlag} from './postvisit.js';
import { z } from 'zod';
import type { Actor } from '../../db.js';
import { practiceBilling } from '../../billing/visit-review.js';
import { impacts } from './clinical-impact.js';
import { parse, type Tx } from './shared.js';

const request = z
  .object({
    kind: z
      .enum(['abnormal', 'result', 'expected', 'task', 'referral', 'report', 'correction', 'evidence','questionnaire','delivery'])
      .optional(),
    overdue: z.boolean().default(false),
    offset: z.int().min(0).max(1000000).default(0),
  })
  .strict();

// Always derive the queue from live source state. Opening the chart never
// acknowledges an abnormal result, resolves a correction, or changes a decision.
export async function safetyInbox(tx: Tx, actor: Actor, raw: unknown) {
  const { kind, overdue, offset } = parse(request, raw);
  const clinic = (await practiceBilling(tx, actor))?.clinic.id ?? null;
  const result = (
    await tx.query(
      impacts +
        `,
 charts AS MATERIALIZED (
  SELECT p.id,concat_ws(' ',p.first_name,p.last_name) AS name FROM public.patients p
  WHERE p.physician_id=$1 AND p.archived_at IS NULL AND NOT EXISTS(
   SELECT FROM public.consent_directives d WHERE d.physician_id=$1 AND d.patient_id=p.id
    AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))
 ), work AS (
  SELECT l.patient_id,l.id,'abnormal' AS kind,l.test_name AS label,coalesce(r.due_date,l.test_date) AS day,r.due_date AS due
  FROM public.lab_results l LEFT JOIN public.result_followthrough r ON r.source_kind='lab' AND r.source_id=l.id
    AND r.physician_id=l.physician_id AND r.patient_id=l.patient_id
  WHERE l.physician_id=$1 AND l.is_abnormal AND r.state IS DISTINCT FROM 'completed'
  UNION ALL
  SELECT r.patient_id,r.id,'result',r.source_kind,r.due_date,r.due_date FROM public.result_followthrough r
  WHERE r.physician_id=$1 AND r.state<>'completed' AND r.due_date<public.clinic_today()
   AND NOT EXISTS(SELECT FROM public.lab_results l WHERE r.source_kind='lab' AND l.id=r.source_id
    AND l.patient_id=r.patient_id AND l.physician_id=$1 AND l.is_abnormal)
  UNION ALL
  SELECT a.patient_id,a.attempt_id,'delivery',a.delivery,a.due_on,a.due_on
  FROM private.delivery_attempts() a WHERE a.due_on IS NOT NULL
  UNION ALL
  SELECT c.patient_id,c.id,'questionnaire',c.state,coalesce(c.due_at,c.scheduled_at)::date,
  CASE WHEN c.due_at<now() AND r.answers=0 THEN c.due_at::date END
  FROM private.postvisit_checks c
  LEFT JOIN LATERAL (SELECT count(*) AS answers,bool_or(${replyFlag}) AS flagged FROM public.portal_messages m
    WHERE m.thread_root_id=c.message_id AND m.sender_type='patient' AND m.patient_id=c.patient_id AND m.physician_id=c.physician_id
    AND NOT public.portal_message_withdrawn(m.thread_root_id)) r ON true
  WHERE c.physician_id=$1 AND (c.state='blocked' OR c.state='sent' AND (r.flagged OR (c.due_at<now() AND r.answers=0)))
  UNION ALL
  SELECT e.patient_id,e.id,'expected',e.title,e.expected_on,e.expected_on FROM public.expected_results e
  WHERE e.physician_id=$1 AND e.state='awaiting' AND e.expected_on<public.clinic_today()
  UNION ALL
  SELECT t.patient_id,t.id,'task',t.title,t.due_date,t.due_date FROM public.tasks t
  WHERE t.physician_id=$1 AND t.status NOT IN ('cancelled','completed') AND t.due_date<public.clinic_today()
  UNION ALL
  SELECT r.patient_id,r.id,'referral',r.specialty,coalesce(e.due_date,r.scheduled_date),coalesce(e.due_date,r.scheduled_date)
  FROM public.referrals r LEFT JOIN public.referral_exceptions e ON e.id=r.id AND e.physician_id=$1 AND e.state='open'
  WHERE r.physician_id=$1 AND r.status IS DISTINCT FROM 'cancelled' AND r.acknowledged_at IS NULL AND r.report_received_at IS NULL
   AND coalesce(e.due_date,r.scheduled_date)<public.clinic_today()
  UNION ALL
  SELECT r.patient_id,r.id,'report',r.specialty,r.report_received_at::date,NULL::date FROM public.referrals r
  WHERE r.physician_id=$1 AND r.status IS DISTINCT FROM 'cancelled' AND r.acknowledged_at IS NULL AND r.report_received_at IS NOT NULL
  UNION ALL
  SELECT a.patient_id,a.artifact,'correction',a.category,a.amended::date,NULL::date FROM affected a
  WHERE NOT EXISTS(SELECT FROM private.clinical_correction_reviews r WHERE r.physician_id=$1 AND r.patient_id=a.patient_id
    AND r.addendum_id=a.addendum AND r.category=a.category AND r.artifact_id=a.artifact)
  UNION ALL
  SELECT c.patient_id,c.id,'evidence',c.title,coalesce(c.due_on,c.updated_at::date),c.due_on
  FROM public.care_cases c WHERE c.physician_id=$1 AND c.kind='decision' AND c.state='open'
   AND EXISTS(SELECT FROM private.chart_evidence_reviews v WHERE v.physician_id=$1 AND v.patient_id=c.patient_id
    AND v.decision_id=c.id AND v.decision_version=c.version AND v.disposition IN ('revisit','uncertain'))
 ), visible AS MATERIALIZED (
  SELECT c.id AS "patientId",c.name,w.id,w.kind,w.label,w.day::text AS day,w.due::text AS due,
   coalesce(w.due<public.clinic_today(),false) AS overdue
  FROM charts c JOIN work w ON w.patient_id=c.id WHERE NOT $5::boolean OR w.due<public.clinic_today()
 ), page AS (
  SELECT * FROM visible WHERE ($4::text IS NULL OR kind=$4)
  ORDER BY overdue DESC,day,kind,id LIMIT 30 OFFSET $6
 )
 SELECT public.clinic_today()::text AS day,now() AS checked,
  coalesce((SELECT jsonb_agg(page ORDER BY overdue DESC,day,kind,id) FROM page),'[]') AS items,
  coalesce((SELECT jsonb_object_agg(kind,n) FROM (SELECT kind,count(*) AS n FROM visible GROUP BY kind) totals),'{}') AS counts`,
      [actor.userId, null, clinic, kind ?? null, overdue, offset],
    )
  ).rows[0]!;
  const patients = Array.from(
    new Set((result.items as Array<{ patientId: string }>).map((i) => i.patientId)),
  );
  if (patients.length)
    await tx.query(
      `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,patient_id)
 SELECT $1,$1,'view','safety_inbox',p.id FROM public.patients p WHERE p.physician_id=$1 AND p.id=ANY($2::uuid[])`,
      [actor.userId, patients],
    );
  return { ...result, offset };
}
