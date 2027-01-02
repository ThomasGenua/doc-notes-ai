import {clinicOperations,operations} from './clinic-operations.js';
import {locationCapacity} from './location-capacity.js';
import { huddle } from './huddle.js';
import { clinicFinance } from './clinic-finance.js';
import { config } from '../../config.js';
import { z } from 'zod';
import { withoutActor, type Actor, type Executor } from '../../db.js';
import { regionalPractice } from '../../account/workspace-region.js';
import { digest, id, parse, WorkflowError } from './shared.js';

// Only the owner and their current, accepted clinical backup see counts.
// Patient identities and source keys never leave this query's aggregation.
async function alerts(tx: Executor, actor: Actor, practice: string) {
  const rows = (
    await tx.query<{
      owner: string;
      name: string;
      version: number | null;
      backup: string | null;
      kind: string;
      count: number;
      oldest: string | null;
      stamp: string;
    }>(
      `
 WITH owners AS (
   SELECT m.user_id AS owner,coalesce(nullif(p.full_name,''),u.email) AS name,c.version,c.backup_id AS backup
   FROM public.practice_members m JOIN public.users u ON u.id=m.user_id AND u.is_active
   LEFT JOIN public.profiles p ON p.user_id=u.id
   LEFT JOIN public.clinic_work_coverage c ON c.physician_id=m.user_id AND c.practice_id=m.practice_id
     AND c.enabled AND c.response='accepted' AND public.clinic_today() BETWEEN c.starts_on AND c.ends_on
     AND EXISTS(SELECT FROM public.practice_members b JOIN public.users bu ON bu.id=b.user_id AND bu.is_active
       WHERE b.practice_id=c.practice_id AND b.user_id=c.backup_id AND b.is_active AND b.role IN ('owner','admin','provider'))
   WHERE m.practice_id=$2 AND m.is_active AND m.role IN ('owner','admin','provider')
     AND (m.user_id=$1 OR c.backup_id=$1)
 ), active AS (
   SELECT p.id,p.physician_id FROM public.patients p JOIN owners o ON o.owner=p.physician_id WHERE p.archived_at IS NULL
 ), unresolved AS (
   SELECT a.physician_id,l.id, 'abnormal' AS kind,coalesce(r.due_date,l.test_date) AS due,concat(l.created_at, l.test_date,l.value,l.unit,l.reference_range,r.updated_at) AS stamp
   FROM active a JOIN public.lab_results l ON l.patient_id=a.id AND l.physician_id=a.physician_id AND l.is_abnormal
   LEFT JOIN public.result_followthrough r ON r.patient_id=l.patient_id AND r.physician_id=l.physician_id AND r.source_kind='lab' AND r.source_id=l.id
   WHERE r.state IS DISTINCT FROM 'completed' AND (r.due_date<public.clinic_today() OR r.due_date IS NULL)
   UNION ALL
   SELECT a.physician_id,r.id,'result',r.due_date,r.updated_at::text FROM active a JOIN public.result_followthrough r ON r.patient_id=a.id AND r.physician_id=a.physician_id
   WHERE r.due_date<public.clinic_today() AND r.state<>'completed' AND NOT EXISTS(
     SELECT FROM public.lab_results l WHERE r.source_kind='lab' AND l.id=r.source_id AND l.patient_id=a.id AND l.physician_id=a.physician_id AND l.is_abnormal)
   UNION ALL
   SELECT a.physician_id,r.id,'referral',CASE WHEN e.state='open' THEN e.due_date ELSE r.scheduled_date END,concat(r.updated_at,e.updated_at)
   FROM active a JOIN public.referrals r ON r.patient_id=a.id AND r.physician_id=a.physician_id
   LEFT JOIN public.referral_exceptions e ON e.id=r.id AND e.physician_id=r.physician_id
   WHERE (e.state='open' AND e.due_date<public.clinic_today()) OR
    (r.status IS DISTINCT FROM 'cancelled' AND r.acknowledged_at IS NULL AND r.report_received_at IS NULL
      AND ((r.sent_at IS NOT NULL AND r.recipient_confirmed_at IS NULL) OR r.scheduled_date<public.clinic_today()))
   UNION ALL
   SELECT a.physician_id,e.id,'expected',e.expected_on,e.updated_at::text FROM active a JOIN public.expected_results e ON e.patient_id=a.id AND e.physician_id=a.physician_id
   WHERE e.state='awaiting' AND e.expected_on<public.clinic_today()
   UNION ALL
   SELECT t.physician_id,t.id,'task',t.due_date,t.updated_at::text FROM public.tasks t JOIN owners o ON o.owner=t.physician_id
   WHERE t.status NOT IN ('cancelled','completed') AND t.due_date<public.clinic_today()
     AND (t.patient_id IS NULL OR EXISTS(SELECT FROM active a WHERE a.id=t.patient_id AND a.physician_id=t.physician_id))
 ) SELECT owner,name,version,backup,kind,count(*)::int,min(due)::text AS oldest,
    md5(string_agg(concat(r.id,r.stamp),',' ORDER BY r.id)) AS stamp
 FROM owners o JOIN unresolved r ON r.physician_id=o.owner GROUP BY owner,name,version,backup,kind ORDER BY name,kind`,
      [actor.userId, practice],
    )
  ).rows;
  const items = rows.map((r) => ({
    owner: r.owner,
    name: r.name,
    mine: r.owner === actor.userId,
    covered: !!r.backup,
    kind: r.kind,
    count: r.count,
    oldest: r.oldest,
    fingerprint: digest({ practice, ...r }),
  }));
  const seen = (
    await tx.query(
      `SELECT fingerprint,seen_at FROM private.safety_acknowledgements
  WHERE (owner_id=$1 OR backup_id=$1) AND fingerprint=ANY($2::text[])`,
      [actor.userId, items.map((i) => i.fingerprint)],
    )
  ).rows;
  return items.map((i) => ({
    ...i,
    seen: seen.find((s) => s.fingerprint === i.fingerprint)?.seen_at ?? null,
  }));
}

// An opt-in covers the clinician's aggregate activity for the last 30 clinic
// days. Compare observations within the same pilot only, weighted by completed
// assisted observations. No baseline means no estimate.
async function metrics(tx: Executor, actor: Actor, practice: string, manager: boolean) {
  return (
    await tx.query(
      `WITH members AS (
   SELECT m.user_id AS physician,coalesce(nullif(p.full_name,''),u.email) AS name,s.physician_id IS NOT NULL AS sharing
   FROM public.practice_members m JOIN public.users u ON u.id=m.user_id AND u.is_active
   JOIN LATERAL private.preferred_practice(m.user_id) current_clinic ON current_clinic.id=m.practice_id
   LEFT JOIN public.profiles p ON p.user_id=m.user_id
   LEFT JOIN private.metric_sharing s ON s.practice_id=m.practice_id AND s.physician_id=m.user_id AND s.joined_at=m.joined_at
   WHERE m.practice_id=$2 AND m.is_active AND m.role IN ('owner','admin','provider') AND (m.user_id=$1 OR ($3 AND s.physician_id IS NOT NULL))
 ), observed AS (
   SELECT o.physician_id,o.pilot_id,avg(minutes) FILTER(WHERE phase='baseline') AS baseline,
    avg(minutes) FILTER(WHERE phase='assisted') AS assisted,count(*) FILTER(WHERE phase='assisted') AS samples
   FROM public.clinic_pilot_observations o JOIN members m ON m.physician=o.physician_id
   JOIN public.practice_work_configs c ON c.id=o.pilot_id AND c.physician_id=o.physician_id AND c.content->>'syntheticOnly'='false'
   WHERE o.workflow='note' AND NOT o.abandoned AND o.observed_on BETWEEN public.clinic_today()-29 AND public.clinic_today()
    AND NOT EXISTS(SELECT FROM public.clinic_pilot_observations stop WHERE stop.pilot_id=o.pilot_id AND stop.safety_stop)
   GROUP BY o.physician_id,o.pilot_id
 ), approvals AS (
    SELECT DISTINCT ON (p.physician_id,p.note_id) p.physician_id,p.duration_ms,p.edited_sections
    FROM public.pilot_metric_events p JOIN members m ON m.physician=p.physician_id
    JOIN public.patient_notes n ON n.physician_id=p.physician_id AND n.id=p.note_id
    WHERE p.event='note_approved' AND n.signed_at>=public.clinic_today()-29
    ORDER BY p.physician_id,p.note_id,p.created_at,p.id
 ), practice AS (
    SELECT country='CA' AND lower(trim(subdivision)) IN ('on','ontario','ca-on') AS ontario
    FROM public.practices WHERE id=$2
 ) SELECT m.name,m.physician=$1 AS mine,m.sharing,
   (SELECT count(duration_ms)::int FROM approvals WHERE physician_id=m.physician) AS measured,
   (SELECT round(sum(duration_ms)/60000.0,2)::float FROM approvals WHERE physician_id=m.physician) AS "reviewedMinutes",
   (SELECT count(edited_sections)::int FROM approvals WHERE physician_id=m.physician) AS "editsMeasured",
   (SELECT count(*)::int FROM approvals WHERE physician_id=m.physician AND edited_sections<>0) AS edited,
   CASE WHEN (SELECT ontario FROM practice) THEN (
     SELECT count(*)::int FROM public.patient_notes n JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=n.physician_id AND p.archived_at IS NULL
     WHERE n.physician_id=m.physician AND n.signed_at>=public.clinic_today()-29 AND n.signed_at<=now()
       AND NOT EXISTS(SELECT FROM private.visit_accounts a WHERE a.physician_id=m.physician AND a.note_id=n.id)
       AND NOT EXISTS(SELECT FROM public.ohip_claims h WHERE h.physician_id=m.physician AND h.note_id=n.id)
   ) END AS unbilled,
   CASE WHEN (SELECT ontario FROM practice) THEN (
     SELECT coalesce(sum(greatest(0,least(r.paid_cents,r.total_cents)-c.baseline)),0)::bigint::text
     FROM private.recovery_cases c JOIN private.ohip_reviews r
       ON r.practice_id=c.practice_id AND r.note_id=c.note_id AND r.physician_id=c.physician_id
     WHERE c.physician_id=m.physician AND c.practice_id=$2 AND c.opened_at>=public.clinic_today()-29
       AND NOT EXISTS(SELECT FROM private.visit_accounts a WHERE a.physician_id=c.physician_id AND a.note_id=c.note_id AND a.stage IN ('paid','adjusted'))
   ) END AS "localRecovery",
   (SELECT count(*)::int FROM public.patient_notes n WHERE n.physician_id=m.physician AND n.signed_at>=public.clinic_today()-29) AS signed,
   (SELECT count(*)::int FROM public.patient_notes n WHERE n.physician_id=m.physician AND n.signed_at>=public.clinic_today()-29 AND nullif(btrim(n.ai_draft),'') IS NOT NULL) AS assisted,
   (SELECT count(*)::int FROM public.tasks t WHERE t.physician_id=m.physician AND t.status NOT IN ('cancelled','completed')) AS outstanding,
   (SELECT round(sum((baseline-assisted)*samples)::numeric,1)::float FROM observed WHERE physician_id=m.physician) AS saved,
   (SELECT coalesce(sum(samples),0)::int FROM observed WHERE physician_id=m.physician AND baseline IS NOT NULL) AS samples,
   CASE WHEN EXISTS(SELECT FROM public.practices p WHERE p.id=$2 AND p.country='CA' AND lower(trim(p.subdivision)) IN ('on','ontario','ca-on'))
    THEN (SELECT coalesce(sum(greatest(0,least(a.paid_cents,(a.packet->>'amount')::int)-c.baseline)),0)::bigint::text
    FROM private.recovery_cases c JOIN private.visit_accounts a ON a.practice_id=c.practice_id AND a.note_id=c.note_id AND a.physician_id=c.physician_id
    WHERE c.physician_id=m.physician AND c.practice_id=$2 AND c.opened_at>=public.clinic_today()-29 AND a.kind='claim'
    AND a.stage IN ('paid','adjusted') AND a.packet->>'model'<>'shadow') END AS recovered
 FROM members m ORDER BY m.physician=$1 DESC,m.name`,
      [actor.userId, practice, manager],
    )
  ).rows;
}

// Sharing grants cover named 30-day totals only. These two complete weeks
// always belong to the viewer, even when the viewer manages the practice.
async function personalWeeks(tx: Executor, actor: Actor, practice: string) {
  return (
    await tx.query(
      `WITH weeks AS (
    SELECT public.clinic_today()-days AS start FROM (VALUES (14),(7)) AS w(days)
  ), notes AS (
    SELECT n.id,n.signed_at::date AS day,nullif(btrim(n.ai_draft),'') IS NOT NULL AS assisted,
      e.duration_ms,
      NOT EXISTS(SELECT FROM private.visit_accounts a WHERE a.physician_id=$1 AND a.note_id=n.id)
        AND NOT EXISTS(SELECT FROM public.ohip_claims h WHERE h.physician_id=$1 AND h.note_id=n.id) AS unbilled
    FROM public.patient_notes n
    JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=$1 AND p.archived_at IS NULL
    LEFT JOIN LATERAL (
      SELECT duration_ms FROM public.pilot_metric_events e
      WHERE e.physician_id=$1 AND e.note_id=n.id AND e.event='note_approved'
      ORDER BY e.created_at,e.id LIMIT 1
    ) e ON true
    WHERE n.physician_id=$1 AND n.signed_at>=public.clinic_today()-14 AND n.signed_at<public.clinic_today()
  )
  SELECT w.start::text AS "from",(w.start+6)::text AS through,count(n.id)::int AS signed,
    count(*) FILTER(WHERE n.assisted)::int AS assisted,count(n.duration_ms)::int AS timed,
    round(avg(n.duration_ms)/60000.0,1)::float AS "reviewMinutes",
    (SELECT count(*)::int FROM public.tasks t WHERE t.physician_id=$1
      AND t.status NOT IN ('cancelled','completed') AND t.due_date BETWEEN w.start AND w.start+6) AS outstanding,
    CASE WHEN EXISTS(SELECT FROM public.practices c WHERE c.id=$2 AND c.country='CA'
      AND lower(trim(c.subdivision)) IN ('on','ontario','ca-on'))
      THEN count(*) FILTER(WHERE n.unbilled)::int END AS unbilled
  FROM weeks w LEFT JOIN notes n ON n.day BETWEEN w.start AND w.start+6
  GROUP BY w.start ORDER BY w.start`,
      [actor.userId, practice],
    )
  ).rows;
}

export async function clinicOutcomes(actor: Actor, action: string, raw: unknown) {
  const operation=action.startsWith('centre-') ? action.slice(7) : '';
  const ack =
    action === 'acknowledge'
      ? parse(z.object({ fingerprint: z.string().length(64), owner: id }).strict(), raw)
      : null;
  const share =
    action === 'sharing' || action === 'huddle-sharing'
      ? parse(z.object({ practiceId: id, enabled: z.boolean() }).strict(), raw)
      : null;
  if (!ack && !share && action !== 'finance' && !operations.includes(operation)) {
    if (!['list', 'alerts','locations'].includes(action)) throw new WorkflowError(400, 'Unknown clinic operation.');
    parse(z.object({}).strict(), raw);
  }
  return withoutActor(async (tx) => {
    await tx.query("SELECT set_config('app.clinic_time_zone',$1,true),set_config('TimeZone',$1,true)", [
      config.CLINIC_TIME_ZONE,
    ]);
    const clinic = await regionalPractice(tx, actor);
    if (!clinic || !['owner', 'admin', 'provider'].includes(clinic.role)) return { clinic: null };
    const member = (
      await tx.query(
        `SELECT m.joined_at::text AS joined_at FROM public.practice_members m JOIN public.users u ON u.id=m.user_id AND u.is_active
    WHERE m.practice_id=$1 AND m.user_id=$2 AND m.role=$3 AND m.is_active FOR SHARE OF m,u`,
        [clinic.id, actor.userId, clinic.role],
      )
    ).rows[0];
    if (!member || (share && share.practiceId !== clinic.id))
      throw new WorkflowError(403, 'Current clinical membership required.');
    if (operations.includes(operation)) return {clinic,...await clinicOperations(tx,actor,clinic,member.joined_at,operation,raw)};
    if(action==='locations')return {clinic,...await locationCapacity(tx,actor,clinic.id)};
    if (action === 'finance') return clinicFinance(tx, actor, clinic, member.joined_at, raw);
    if (share && action === 'sharing') {
      if (share.enabled)
        await tx.query(
          `INSERT INTO private.metric_sharing(practice_id,physician_id,joined_at) VALUES($1,$2,$3)
       ON CONFLICT(practice_id,physician_id) DO UPDATE SET joined_at=excluded.joined_at`,
          [clinic.id, actor.userId, member.joined_at],
        );
      else
        await tx.query('DELETE FROM private.metric_sharing WHERE practice_id=$1 AND physician_id=$2', [
          clinic.id,
          actor.userId,
        ]);
    }
    const items = await alerts(tx, actor, clinic.id);
    if (ack) {
      const item = items.find((i) => i.owner === ack.owner && !i.mine && i.fingerprint === ack.fingerprint);
      if (!item) throw new WorkflowError(409, 'This alert or its coverage changed. Refresh the dashboard.');
      await tx.query(
        `INSERT INTO private.safety_acknowledgements(owner_id,backup_id,fingerprint) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,
        [ack.owner, actor.userId, item.fingerprint],
      );
      item.seen = new Date();
    }
    await tx.query(
      `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,new_values)
    VALUES($1,$2,$3,'clinic_outcomes',$4,$5::jsonb)`,
      [
        ack?.owner ?? actor.userId,
        actor.userId,
        ack || share ? 'update' : 'view',
        clinic.id,
        JSON.stringify({ action, enabled: share?.enabled, fingerprint: ack?.fingerprint }),
      ],
    );
    if (action === 'alerts') return { clinic, alerts: items };
    return {
      clinic,
      alerts: items,
      huddle: await huddle(
        tx,
        clinic.id,
        actor.userId,
        clinic.role === 'owner',
        member.joined_at,
        action === 'huddle-sharing' ? share?.enabled : undefined,
      ),
      personalWeeks: await personalWeeks(tx, actor, clinic.id),
      metrics: await metrics(tx, actor, clinic.id, clinic.role !== 'provider'),
    };
  });
}
