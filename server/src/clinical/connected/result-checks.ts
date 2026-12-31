import { z } from 'zod';
import type { Actor } from '../../db.js';
import { id, parse, type Tx, WorkflowError } from './shared.js';

// The same fields as readResult. Match its canonical JSON in PostgreSQL so
// completed labs can be checked without sending a chart's contents to Node.
// pg returns NUMERIC and DATE as strings, including any decimal scale.
export const labFields = [
  'id',
  'is_abnormal',
  'physician_notes',
  'reference_range',
  'test_date',
  'test_name',
  'unit',
  'value',
] as const;
const fields = labFields.map((key) => {
  const cast = key === 'test_date' || key === 'value' ? '::text' : '';
  return `'"${key}":' || coalesce(to_json(l.${key}${cast})::text,'null')`;
});
export const currentLabHash = `encode(sha256(convert_to('{' || ${fields.join(" || ',' || ")} || '}', 'UTF8')), 'hex')`;

const active = `p.physician_id=$1 AND p.archived_at IS NULL AND NOT EXISTS (
  SELECT FROM public.consent_directives c WHERE c.patient_id=p.id AND c.physician_id=$1
    AND c.effective_on<=public.clinic_today() AND (c.withdrawn_on IS NULL OR c.withdrawn_on>public.clinic_today()))`;
const filters = z
  .object({
    patientId: id.optional(),
    stage: z
      .enum(['all', 'changed', 'untracked', 'received', 'reviewed', 'communicated', 'follow_up'])
      .default('all'),
    flagged: z.boolean().default(false),
    overdue: z.boolean().default(false),
    offset: z.int().min(0).max(1000000).default(0),
  })
  .strict();
const comparison = z
  .object({ patientId: id, sourceId: id, stamp: z.string().regex(/^[0-9a-f]{64}$/) })
  .strict();

async function viewed(tx: Tx, actor: Actor, patients: string[], topic: string) {
  if (!patients.length) return;
  await tx.query(
    `INSERT INTO public.audit_logs (physician_id,actor_id,patient_id,table_name,action)
   SELECT $1,$1,p.id,$3,'view' FROM public.patients p WHERE p.physician_id=$1 AND p.id=ANY($2::uuid[])`,
    [actor.userId, patients, topic],
  );
}

export async function resultChecks(tx: Tx, actor: Actor, raw: unknown) {
  const b = parse(filters, raw);
  // A single snapshot keeps stage counts, current source identities and dates
  // consistent. Untracked documents must be explicitly linked to an open referral.
  const page = (
    await tx.query<{
      items: { patientId: string }[];
      counts: Record<string, number>;
      today: string;
      checked: string;
    }>(
      `WITH charts AS MATERIALIZED (
      SELECT p.id,concat_ws(' ',p.first_name,p.last_name) AS name,p.date_of_birth AS dob
      FROM public.patients p WHERE ${active} AND ($2::uuid IS NULL OR p.id=$2)
    ), labs AS MATERIALIZED (
      SELECT l.patient_id,l.id,l.test_name AS title,l.test_date AS day,l.is_abnormal AS flagged,
        ${currentLabHash} AS stamp
      FROM public.lab_results l JOIN charts p ON p.id=l.patient_id
      WHERE l.physician_id=$1
    ), work AS (
      SELECT l.patient_id,l.id,'lab' AS kind,l.title,l.day,l.flagged,l.stamp,
        CASE WHEN r.id IS NULL THEN 'untracked' WHEN r.source_hash<>l.stamp THEN 'changed' ELSE r.state END AS stage,
        r.due_date AS due,r.updated_at
      FROM labs l LEFT JOIN public.result_followthrough r
        ON r.source_kind='lab' AND r.source_id=l.id AND r.patient_id=l.patient_id AND r.physician_id=$1
      WHERE r.state IS DISTINCT FROM 'completed' OR r.source_hash<>l.stamp
      UNION ALL
      SELECT d.patient_id,d.id,'document',d.file_name,
        (d.uploaded_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date,false,NULL,
        coalesce(r.state,'untracked'),r.due_date,r.updated_at
      FROM public.patient_documents d JOIN charts p ON p.id=d.patient_id
      JOIN public.document_text_reviews v ON v.document_id=d.id AND v.physician_id=d.physician_id
        AND v.patient_id=d.patient_id AND v.state='approved' AND v.source_path=d.file_path
      LEFT JOIN public.result_followthrough r ON r.source_kind='document' AND r.source_id=d.id
        AND r.patient_id=d.patient_id AND r.physician_id=$1
      WHERE d.physician_id=$1 AND d.withdrawn_at IS NULL AND NOT EXISTS
        (SELECT FROM public.document_filing_corrections c WHERE c.document_id=d.id)
        AND (r.state<>'completed' OR (r.id IS NULL AND EXISTS (
          SELECT FROM public.referrals f WHERE f.report_document_id=d.id AND f.patient_id=d.patient_id
           AND f.physician_id=$1 AND f.report_received_at IS NOT NULL AND f.acknowledged_at IS NULL
           AND f.status IS DISTINCT FROM 'cancelled')))
    ), visible AS MATERIALIZED (
      SELECT p.id AS "patientId",p.name,p.dob,w.id,w.kind,w.title,w.day,w.flagged,w.stamp,w.stage,w.due,
        (w.updated_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date AS "lastAction",
        coalesce(w.due<public.clinic_today(),false) AS overdue
      FROM work w JOIN charts p ON p.id=w.patient_id
      WHERE (NOT $4::boolean OR w.flagged) AND (NOT $5::boolean OR w.due<public.clinic_today())
    ), page AS (
      SELECT * FROM visible WHERE $3='all' OR stage=$3
      ORDER BY (stage='changed') DESC,overdue DESC,flagged DESC,coalesce(due,"lastAction",day),kind,id
      LIMIT 25 OFFSET $6
    )
    SELECT public.clinic_today()::text AS today,now() AS checked,
      coalesce((SELECT jsonb_agg(page ORDER BY (stage='changed') DESC,overdue DESC,flagged DESC,
        coalesce(due,"lastAction",day),kind,id) FROM page),'[]') AS items,
      coalesce((SELECT jsonb_object_agg(stage,n) FROM
        (SELECT stage,count(*)::int AS n FROM visible GROUP BY stage) c),'{}') AS counts`,
      [actor.userId, b.patientId ?? null, b.stage, b.flagged, b.overdue, b.offset],
    )
  ).rows[0]!;
  await viewed(
    tx,
    actor,
    page.items.map((i) => i.patientId),
    'result_checks',
  );
  return { ...page, offset: b.offset };
}

export async function compareReading(tx: Tx, actor: Actor, raw: unknown) {
  const b = parse(comparison, raw);
  const row = (
    await tx.query<{
      day: string;
      value: string | null;
      unit: string | null;
      range: string | null;
      previous: string | null;
      previousValue: string | null;
      previousRange: string | null;
      previousFlagged: boolean | null;
      delta: string | null;
      ambiguous: boolean;
    }>(
      `WITH focus AS (
      SELECT l.* FROM public.lab_results l JOIN public.patients p ON p.id=l.patient_id
      WHERE ${active} AND l.physician_id=$1 AND l.patient_id=$2 AND l.id=$3 AND ${currentLabHash}=$4
    ), readings AS (
      SELECT r.test_date,r.value,r.reference_range,r.is_abnormal
      FROM focus f JOIN public.lab_results r ON r.test_name=f.test_name AND r.unit=f.unit
        AND r.patient_id=f.patient_id AND r.physician_id=f.physician_id AND r.test_date<=f.test_date
      WHERE nullif(trim(f.unit),'') IS NOT NULL AND nullif(trim(f.test_name),'') IS NOT NULL
    ), earlier AS (
      SELECT * FROM readings WHERE test_date<(SELECT test_date FROM focus)
      ORDER BY test_date DESC LIMIT 1
    ), compared AS (
      SELECT f.test_date AS day,f.value,f.reference_range,f.unit,r.test_date AS previous,
        r.value AS prior,r.reference_range AS prior_range,r.is_abnormal AS prior_flag,
        EXISTS (SELECT FROM readings WHERE test_date IN (f.test_date,r.test_date) GROUP BY test_date HAVING count(*)>1) AS ambiguous
      FROM focus f LEFT JOIN earlier r ON true
    )
    SELECT day,value::text,unit,reference_range AS range,previous,ambiguous,
      CASE WHEN NOT ambiguous THEN prior::text END AS "previousValue",
      CASE WHEN NOT ambiguous THEN prior_range END AS "previousRange",
      CASE WHEN NOT ambiguous THEN prior_flag END AS "previousFlagged",
      CASE WHEN NOT ambiguous AND value::text NOT IN ('NaN','Infinity','-Infinity')
        AND prior::text NOT IN ('NaN','Infinity','-Infinity') THEN (value-prior)::text END AS delta
    FROM compared`,
      [actor.userId, b.patientId, b.sourceId, b.stamp],
    )
  ).rows[0];
  if (!row) throw new WorkflowError(409, 'Refresh the result list and review the current reading.');
  await viewed(tx, actor, [b.patientId], 'result_comparison');
  return row;
}
