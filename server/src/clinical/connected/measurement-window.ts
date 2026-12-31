import { z } from 'zod';
import type { Actor } from '../../db.js';
import { id, parse, type Tx, WorkflowError } from './shared.js';

const request = z
  .object({
    patientId: id,
    sourceId: id,
    kind: z.enum(['prescription', 'note']),
    days: z.union([z.literal(30), z.literal(90), z.literal(180)]),
  })
  .strict();

type Reading = {
  id: string;
  day: string;
  offset: number;
  name: string;
  unit: string | null;
  value: string;
  flagged: boolean | null;
  tracked: boolean;
  range: string | null;
  delta: string | null;
};

// One statement so the dates, source, consent and observations all belong to
// the same snapshot. Prescription time is the record date, not a start date.
// No interpretation of direction, adherence, or response is made here.
export async function measurementWindow(tx: Tx, actor: Actor, raw: unknown) {
  const b = parse(request, raw);
  const result = (
    await tx.query<{
      day: string;
      start: string;
      through: string;
      label: string;
      results: Reading[];
      events: { id: string; kind: string; day: string; label: string }[];
    }>(
      `WITH anchor AS (
   SELECT (x.at AT TIME ZONE current_setting('app.clinic_time_zone'))::date AS day,x.label
   FROM public.patients p JOIN LATERAL (
    SELECT n.signed_at AS at,coalesce(n.chief_complaint,n.template_name,'') AS label
    FROM public.patient_notes n WHERE $4='note' AND n.id=$3 AND n.patient_id=p.id AND n.physician_id=$1
    UNION ALL
    SELECT r.created_at,concat_ws(' · ',r.medication_name,r.dosage,r.frequency)
    FROM public.prescriptions r WHERE $4='prescription' AND r.id=$3 AND r.patient_id=p.id AND r.physician_id=$1
   ) x ON x.at<=now()
   WHERE p.id=$2 AND p.physician_id=$1 AND p.archived_at IS NULL AND NOT EXISTS (
    SELECT FROM public.consent_directives c WHERE c.patient_id=p.id AND c.physician_id=$1
    AND c.effective_on<=public.clinic_today() AND (c.withdrawn_on IS NULL OR c.withdrawn_on>public.clinic_today()))
 ), period AS (
   SELECT day,label, day-$5::int AS start,least(day+$5::int,public.clinic_today()) AS finish FROM anchor
 ), readings AS MATERIALIZED (
   SELECT l.id,l.test_date AS day,l.test_date-p.day AS offset_days,l.test_name AS name,l.unit,
     l.value,l.is_abnormal AS flagged,l.reference_range AS range,
     EXISTS(SELECT FROM public.result_followthrough f WHERE f.physician_id=$1 AND f.patient_id=$2
       AND f.source_kind='lab' AND f.source_id=l.id) AS tracked
   FROM public.lab_results l CROSS JOIN period p
   WHERE l.patient_id=$2 AND l.physician_id=$1 AND l.test_date BETWEEN p.start AND p.finish AND l.value IS NOT NULL
   ORDER BY l.test_date DESC,l.id LIMIT 401
 ), comparisons AS (
   SELECT *,max(day) FILTER(WHERE offset_days<0) OVER w AS prior,
     max(day) FILTER(WHERE offset_days>0) OVER w AS latest
   FROM readings WINDOW w AS (PARTITION BY name,unit)
 ), changes AS (
   SELECT name,unit,(max(value) FILTER(WHERE day=latest)-max(value) FILTER(WHERE day=prior))::text AS delta
   FROM comparisons WHERE nullif(trim(unit),'') IS NOT NULL AND nullif(trim(name),'') IS NOT NULL
   GROUP BY name,unit HAVING count(*) FILTER(WHERE day=prior)=1 AND count(*) FILTER(WHERE day=latest)=1
 ), events AS (
   SELECT n.id,'note' AS kind,(n.signed_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date AS day,
     coalesce(n.chief_complaint,n.template_name,'') AS label
   FROM public.patient_notes n WHERE n.patient_id=$2 AND n.physician_id=$1 AND n.signed_at<=now()
   UNION ALL
   SELECT r.id,'prescription',(r.created_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date,
     concat_ws(' · ',r.medication_name,r.dosage,r.frequency)
   FROM public.prescriptions r WHERE r.patient_id=$2 AND r.physician_id=$1 AND r.created_at<=now()
   UNION ALL
   SELECT id,'expected',expected_on,title FROM public.expected_results
   WHERE patient_id=$2 AND physician_id=$1 AND state='awaiting'
 )
 SELECT p.day::text,p.start::text,p.finish::text AS through,p.label,
   coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'unit',r.unit,'value',r.value::text,
     'day',r.day,'offset',r.offset_days,'flagged',r.flagged,'tracked',r.tracked,'range',r.range,'delta',c.delta) ORDER BY r.day,r.id)
     FROM readings r LEFT JOIN changes c USING(name,unit)),'[]') AS results,
   coalesce((SELECT jsonb_agg(e ORDER BY e.day,e.id) FROM (
      SELECT * FROM events WHERE day BETWEEN p.start AND p.finish AND (id<>$3 OR kind<>$4)
      ORDER BY day DESC,id LIMIT 51) e),'[]') AS events
 FROM period p`,
      [actor.userId, b.patientId, b.sourceId, b.kind, b.days],
    )
  ).rows[0];
  if (!result) throw new WorkflowError(404, 'This chart source is unavailable.');
  const { results, events, ...period } = result;
  const partial = results.length > 400;
  const groups = new Map<
    string,
    {
      name: string;
      unit: string | null;
      delta: string | null;
      points: Omit<Reading, 'name' | 'unit' | 'delta'>[];
    }
  >();
  for (const { name, unit, delta, ...r } of results.slice(-400)) {
    const key = JSON.stringify([name, unit]);
    if (!groups.has(key))
      groups.set(key, {
        name,
        unit,
        delta: !partial && delta && Number.isFinite(Number(delta)) ? delta : null,
        points: [],
      });
    groups.get(key)!.points.push(r);
  }
  return {
    ...period,
    partial,
    events: events.slice(-50),
    moreEvents: events.length > 50,
    series: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}
