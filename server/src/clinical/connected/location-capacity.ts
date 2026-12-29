import type { Actor, Executor } from '../../db.js';

// Each physician's calendar belongs only to their preferred practice. Joining a
// second site does not share that calendar. Staffing is a membership count.
export async function locationCapacity(tx: Executor, actor: Actor, current: string) {
  const rows = (
    await tx.query(
      `WITH sites AS MATERIALIZED (
 SELECT p.id,p.name,p.country,p.subdivision,m.role FROM public.practices p
 JOIN public.practice_members m ON m.practice_id=p.id AND m.user_id=$1 AND m.is_active
 WHERE m.role='owner' OR (p.id=$2 AND m.role IN ('admin','provider'))
 ), clinicians AS MATERIALIZED (
 SELECT s.id AS site,m.user_id AS clinician,
 (m.user_id=$1 OR (s.role='owner' AND h.physician_id IS NOT NULL)) AS calendar,
 (m.user_id=$1 OR (s.role='owner' AND b.physician_id IS NOT NULL)) AS finance
 FROM sites s JOIN public.practice_members m ON m.practice_id=s.id AND m.is_active AND m.role IN ('owner','admin','provider')
 JOIN public.users u ON u.id=m.user_id AND u.is_active
 JOIN LATERAL private.preferred_practice(m.user_id) p ON p.id=s.id
 LEFT JOIN private.huddle_sharing h ON h.practice_id=s.id AND h.physician_id=m.user_id AND h.joined_at=m.joined_at
 LEFT JOIN private.billing_metric_sharing b ON b.practice_id=s.id AND b.physician_id=m.user_id AND b.joined_at=m.joined_at
 ), schedules AS MATERIALIZED (
 SELECT c.site,c.clinician,a.id,a.status,a.scheduled_at,a.scheduled_at+make_interval(mins=>a.duration_minutes) AS ends,
 (a.scheduled_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date AS day,
 (SELECT max(e.created_at) FROM public.appointment_events e WHERE e.appointment_id=a.id AND e.physician_id=c.clinician AND e.event_type='completed') AS finished
 FROM clinicians c JOIN public.appointments a ON a.physician_id=c.clinician AND c.calendar
 JOIN public.patients p ON p.id=a.patient_id AND p.physician_id=c.clinician AND p.archived_at IS NULL
 WHERE a.scheduled_at>=public.clinic_today()-90 AND a.scheduled_at<public.clinic_today()
 AND NOT EXISTS(SELECT FROM public.consent_directives d WHERE d.physician_id=c.clinician AND d.patient_id=p.id AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))
 ), intervals AS (
 SELECT *,max(ends) OVER(PARTITION BY site,clinician,day ORDER BY scheduled_at,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prior
 FROM schedules WHERE status NOT IN ('cancelled','no-show')
 ), gaps AS (
 SELECT site,extract(isodow FROM day)::int AS weekday,extract(hour FROM prior AT TIME ZONE current_setting('app.clinic_time_zone'))::int AS hour,
 count(*)::int AS gaps,sum(floor(extract(epoch FROM scheduled_at-prior)/60))::int AS minutes
 FROM intervals WHERE scheduled_at-prior BETWEEN interval '15 minutes' AND interval '90 minutes'
 GROUP BY 1,2,3 HAVING count(DISTINCT day)>=3
 ), cancellations AS (
 SELECT site,extract(isodow FROM day)::int AS weekday,
 extract(hour FROM scheduled_at AT TIME ZONE current_setting('app.clinic_time_zone'))::int AS hour,
 count(*)::int AS visits,count(*) FILTER(WHERE status='cancelled')::int AS cancelled
 FROM schedules GROUP BY 1,2,3 HAVING count(DISTINCT day) FILTER(WHERE status='cancelled')>=3
 ), bills AS (
 SELECT c.site,r.physician_id,r.note_id,r.paid_cents FROM clinicians c JOIN private.ohip_reviews r ON r.practice_id=c.site AND r.physician_id=c.clinician
 WHERE c.finance AND r.service_day BETWEEN public.clinic_today()-90 AND public.clinic_today()-1
 UNION ALL
 SELECT c.site,a.physician_id,a.note_id,a.paid_cents FROM clinicians c JOIN private.visit_accounts a ON a.practice_id=c.site AND a.physician_id=c.clinician
 WHERE c.finance AND a.kind='claim' AND a.packet->>'model'='fee' AND (a.packet->>'day')::date BETWEEN public.clinic_today()-90 AND public.clinic_today()-1
 AND NOT EXISTS(SELECT FROM private.visit_accounts x WHERE x.practice_id=c.site AND x.physician_id=c.clinician AND x.note_id=a.note_id AND x.packet->>'corrects'=a.id::text)
 ), clean AS (
 SELECT site,physician_id,note_id,max(paid_cents) AS paid FROM bills GROUP BY 1,2,3 HAVING count(*)=1
 )
 SELECT s.id,s.name,
 CASE WHEN s.role='owner' THEN (SELECT count(*)::int FROM public.practice_members m JOIN public.users u ON u.id=m.user_id AND u.is_active WHERE m.practice_id=s.id AND m.is_active AND m.role='staff') END AS staff,
 (SELECT count(*)::int FROM clinicians c WHERE c.site=s.id AND c.calendar) AS clinicians,
 count(a.id)::int AS visits,count(*) FILTER(WHERE a.status='cancelled')::int AS cancellations,count(*) FILTER(WHERE a.status='no-show')::int AS missed,
 count(*) FILTER(WHERE a.status='completed' AND a.finished BETWEEN a.scheduled_at AND a.ends+interval '2 hours' AND a.finished>a.ends+interval '10 minutes')::int AS late,
 CASE WHEN s.country='CA' AND lower(trim(s.subdivision)) IN ('on','ca-on','ontario') THEN (SELECT sum(paid)::text FROM clean WHERE site=s.id) END AS paid,
 coalesce((SELECT jsonb_agg(x ORDER BY x.cancelled DESC,x.weekday,x.hour) FROM cancellations x WHERE x.site=s.id),'[]') AS cancellations_by_hour,
 coalesce((SELECT jsonb_agg(g ORDER BY g.minutes DESC,g.weekday,g.hour) FROM gaps g WHERE g.site=s.id),'[]') AS patterns
 FROM sites s LEFT JOIN schedules a ON a.site=s.id GROUP BY s.id,s.name,s.country,s.subdivision,s.role ORDER BY s.name,s.id`,
      [actor.userId, current],
    )
  ).rows;
  await tx.query(
    "INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name) VALUES($1,$1,'view','location_capacity')",
    [actor.userId],
  );
  return { rows };
}
