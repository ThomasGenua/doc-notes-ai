import type { Executor } from '../../db.js';
import { bookingJoin, bookingState, noDirective } from './visit-booking.js';
import { latestCallbackJoin } from './booking-callback-data.js';

// Operational sharing is independent of safety cover and monthly analytics.
// Even the owner receives only counts, never a cross-clinician list of visits.
export async function huddle(
  tx: Executor,
  practice: string,
  user: string,
  owner: boolean,
  joined: string,
  share?: boolean,
) {
  if (share === true)
    await tx.query(
      `INSERT INTO private.huddle_sharing(practice_id,physician_id,joined_at) VALUES($1,$2,$3)
 ON CONFLICT (practice_id,physician_id) DO UPDATE SET joined_at=excluded.joined_at`,
      [practice, user, joined],
    );
  if (share === false)
    await tx.query('DELETE FROM private.huddle_sharing WHERE practice_id=$1 AND physician_id=$2', [
      practice,
      user,
    ]);
  const { rows } = await tx.query(
    `WITH members AS MATERIALIZED (
  SELECT m.user_id,s.physician_id IS NOT NULL AS sharing
  FROM public.practice_members m JOIN public.users u ON u.id=m.user_id AND u.is_active
  JOIN LATERAL private.preferred_practice(m.user_id) current_clinic ON current_clinic.id=m.practice_id
  LEFT JOIN private.huddle_sharing s ON s.practice_id=m.practice_id AND s.physician_id=m.user_id AND s.joined_at=m.joined_at
  WHERE m.practice_id=$1 AND m.is_active AND m.role IN ('owner','admin','provider')
  AND (m.user_id=$2 OR ($3::boolean AND s.physician_id IS NOT NULL))
 ), active AS (
  SELECT p.id,p.physician_id FROM public.patients p JOIN members m ON p.physician_id=m.user_id WHERE p.archived_at IS NULL
  AND NOT EXISTS(SELECT FROM public.consent_directives d WHERE d.patient_id=p.id AND d.physician_id=p.physician_id AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))
 ), visits AS (
  SELECT a.*,max(a.scheduled_at+make_interval(mins=>a.duration_minutes)) FILTER(WHERE a.status IN ('scheduled','confirmed'))
   OVER(PARTITION BY a.physician_id ORDER BY a.scheduled_at,a.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prior_end
  FROM public.appointments a JOIN active p ON p.id=a.patient_id AND p.physician_id=a.physician_id
  WHERE a.scheduled_at>=public.clinic_today() AND a.scheduled_at<public.clinic_today()+1 AND a.status IN ('scheduled','confirmed','completed')
 ), recent AS (
  SELECT a.status FROM public.appointments a JOIN active p ON p.id=a.patient_id AND p.physician_id=a.physician_id
  WHERE a.scheduled_at>=(public.clinic_today()-28)::timestamp AT TIME ZONE current_setting('app.clinic_time_zone')
   AND a.scheduled_at<public.clinic_today()::timestamp AT TIME ZONE current_setting('app.clinic_time_zone')
 ), queued AS (
  SELECT r.id FROM private.visit_booking_requests r JOIN active p ON p.id=r.patient_id AND p.physician_id=r.physician_id
  ${bookingJoin} ${latestCallbackJoin}
  WHERE r.practice_id=$1 AND (${bookingState}) IN ('requested','rebook') AND ${noDirective}
   AND r.through_day<=public.clinic_today() AND (cb.booking_revision IS DISTINCT FROM coalesce(link.revision,0) OR cb.outcome IS DISTINCT FROM 'declined')
 ) SELECT public.clinic_today()::text AS day,(SELECT count(*)::int FROM members) AS clinicians,
 (SELECT sharing FROM members WHERE user_id=$2) AS sharing,
 CASE WHEN $3 THEN (SELECT count(*)::int FROM private.desk_requests d WHERE d.practice_id=$1 AND d.handled_at IS NULL AND d.created_at<now()-interval '24 hours') END AS "lateCalls",
 (SELECT count(*)::int FROM recent WHERE status='completed') AS completed,
 (SELECT count(*)::int FROM recent WHERE status='no-show') AS missed,
 (SELECT count(*)::int FROM recent WHERE status='cancelled') AS cancelled,
 (SELECT count(*)::int FROM queued) AS bookings,
 (SELECT count(*)::int FROM public.tasks t JOIN members m ON m.user_id=t.physician_id
 WHERE t.status NOT IN ('cancelled','completed') AND t.due_date<public.clinic_today() AND
 (t.patient_id IS NULL OR EXISTS(SELECT FROM active p WHERE p.id=t.patient_id AND p.physician_id=t.physician_id))) AS overdue,
 count(*)::int AS visits,
 count(*) FILTER(WHERE v.scheduled_at>now() AND v.status='scheduled')::int AS unconfirmed,
 count(*) FILTER(WHERE v.scheduled_at>now() AND v.status IN ('scheduled','confirmed') AND v.prior_end>v.scheduled_at)::int AS overlaps,
 count(*) FILTER(WHERE v.status='completed' AND NOT EXISTS(SELECT FROM public.patient_notes n WHERE n.physician_id=v.physician_id AND n.patient_id=v.patient_id AND n.signed_at IS NOT NULL AND (n.appointment_id=v.id OR n.id=v.documenting_note_id)))::int AS unsigned
 FROM visits v`,
    [practice, user, owner],
  );
  return rows[0];
}
