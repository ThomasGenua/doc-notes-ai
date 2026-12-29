import { z } from 'zod';
import type { Actor, Executor } from '../../db.js';
import { id, parse, WorkflowError } from './shared.js';

const request = z
  .object({
    practiceId: id,
    month: z.string().regex(/^20\d\d-(0[1-9]|1[012])$/),
    share: z.boolean().optional(),
  })
  .strict();

export async function clinicFinance(
  tx: Executor,
  actor: Actor,
  clinic: { id: string; role: string; country: string; subdivision: string | null },
  joined: string,
  raw: unknown,
) {
  const { practiceId, month, share } = parse(request, raw);
  if (
    clinic.id !== practiceId ||
    clinic.country !== 'CA' ||
    !['on', 'ontario', 'ca-on'].includes(clinic.subdivision?.trim().toLowerCase() ?? '')
  )
    throw new WorkflowError(403, 'Ontario clinic required.');
  const scope = [practiceId, actor.userId];
  if (share === true)
    await tx.query(
      `INSERT INTO private.billing_metric_sharing(practice_id,physician_id,joined_at) VALUES($1,$2,$3)
 ON CONFLICT (practice_id,physician_id) DO UPDATE SET joined_at=excluded.joined_at`,
      [...scope, joined],
    );
  if (share === false)
    await tx.query(
      'DELETE FROM private.billing_metric_sharing WHERE practice_id=$1 AND physician_id=$2',
      scope,
    );

  // The two submissions for a conflicted note can even fall in different months.
  // Detect overlaps before filtering the cohort. External imports never join either ledger.
  const rows = (
    await tx.query(
      `WITH members AS MATERIALIZED (
  SELECT m.user_id AS physician,coalesce(nullif(p.full_name,''),u.email) AS name,s.physician_id IS NOT NULL AS sharing
  FROM public.practice_members m JOIN public.users u ON u.id=m.user_id AND u.is_active
  JOIN LATERAL private.preferred_practice(m.user_id) current_clinic ON current_clinic.id=m.practice_id
  LEFT JOIN public.profiles p ON p.user_id=m.user_id
  LEFT JOIN private.billing_metric_sharing s ON s.practice_id=m.practice_id AND s.physician_id=m.user_id AND s.joined_at=m.joined_at
  WHERE m.practice_id=$1 AND m.is_active AND m.role IN ('owner','admin','provider')
   AND (m.user_id=$2 OR ($3::boolean AND s.physician_id IS NOT NULL))
 ), claims AS (
  SELECT r.physician_id,r.note_id,r.service_day,r.total_cents AS amount,r.paid_cents AS paid,c.status AS stage
  FROM private.ohip_reviews r JOIN members m ON m.physician=r.physician_id
  JOIN public.ohip_claims c ON c.physician_id=r.physician_id AND c.id=r.claim_id AND c.note_id=r.note_id
  WHERE r.practice_id=$1
  UNION ALL
  SELECT a.physician_id,a.note_id,(a.packet->>'day')::date,(a.packet->>'amount')::int,a.paid_cents,a.stage
  FROM private.visit_accounts a JOIN members m ON m.physician=a.physician_id
  WHERE a.practice_id=$1 AND a.kind='claim' AND a.packet->>'model'<>'shadow'
    AND NOT EXISTS(SELECT FROM private.visit_accounts replacement
      WHERE replacement.practice_id=a.practice_id AND replacement.physician_id=a.physician_id
       AND replacement.note_id=a.note_id AND replacement.kind='claim' AND replacement.packet->>'corrects'=a.id::text)
 ), counted AS (
  SELECT *,count(*) OVER(PARTITION BY physician_id,note_id) AS copies FROM claims
 ), history AS (
  SELECT physician_id,count(*)::int AS samples,
    sum(greatest(0,least(paid,amount)))::numeric/sum(amount) AS ratio
  FROM counted WHERE copies=1 AND amount>0 AND paid IS NOT NULL AND stage IN ('paid','adjusted','rejected')
   AND service_day<least($4::date,public.clinic_today())-60
   AND service_day>=least($4::date,public.clinic_today())-425 GROUP BY physician_id
 ), monthly AS (
  SELECT physician_id,
   count(*) FILTER(WHERE copies=1 AND stage='submitted' AND amount>paid)::int AS submitted,
   sum(greatest(amount-paid,0)) FILTER(WHERE copies=1 AND stage='submitted') AS pending,
   sum(greatest(round(amount*h.ratio)-paid,0)) FILTER(WHERE copies=1 AND stage='submitted' AND h.samples>=10 AND amount>paid) AS forecast,
   count(DISTINCT note_id) FILTER(WHERE copies>1)::int AS conflicts,
   count(*) FILTER(WHERE copies=1)::int AS claims,
   count(*) FILTER(WHERE copies=1 AND stage IN ('draft','ready','batched','prepared','received'))::int AS drafts,
   count(*) FILTER(WHERE copies=1 AND stage='rejected')::int AS rejected,
   count(*) FILTER(WHERE copies=1 AND paid<amount)::int AS outstanding,
   sum(amount) FILTER(WHERE copies=1) AS billed,
   sum(paid) FILTER(WHERE copies=1) AS paid,
   sum(greatest(amount-paid,0)) FILTER(WHERE copies=1) AS balance
  FROM counted LEFT JOIN history h USING(physician_id) WHERE service_day>=$4::date AND service_day<$4::date+interval '1 month' GROUP BY physician_id
 ), imports AS (
   SELECT a.physician_id,count(*) FILTER(WHERE a.closed_at IS NULL)::int AS cases,
    sum(greatest(least(a.billed,a.paid)-a.baseline,0)) AS additional
   FROM private.audit_recovery a JOIN members m ON m.physician=a.physician_id
   WHERE a.practice_id=$1 AND a.service_day>=$4::date AND a.service_day<$4::date+interval '1 month' GROUP BY a.physician_id
 )
 SELECT m.name,m.physician=$2 AS mine,m.sharing,coalesce(f.claims,0) AS claims,coalesce(f.drafts,0) AS drafts,
 coalesce(f.rejected,0) AS rejected,coalesce(f.conflicts,0) AS conflicts,coalesce(f.outstanding,0) AS outstanding,
 coalesce(f.billed,0)::float8 AS billed,coalesce(f.paid,0)::float8 AS paid,coalesce(f.balance,0)::float8 AS balance,
 coalesce(f.submitted,0) AS submitted,coalesce(f.pending,0)::float8 AS pending,
 coalesce(h.samples,0) AS samples,CASE WHEN h.samples>=10 THEN round(100*h.ratio,1)::float8 END AS rate,
 CASE WHEN h.samples>=10 THEN coalesce(f.forecast,0)::float8 END AS forecast,
 coalesce(i.cases,0) AS cases,coalesce(i.additional,0)::float8 AS additional
 FROM members m LEFT JOIN history h ON h.physician_id=m.physician LEFT JOIN monthly f ON f.physician_id=m.physician LEFT JOIN imports i ON i.physician_id=m.physician
 ORDER BY mine DESC,balance DESC,m.name,m.physician`,
      [...scope, clinic.role === 'owner', month + '-01'],
    )
  ).rows;
  await tx.query(
    `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,new_values)
  VALUES($1,$1,$2,'clinic_finance',$3,$4::jsonb)`,
    [
      actor.userId,
      share === undefined ? 'view' : 'update',
      practiceId,
      JSON.stringify({ month, share, count: rows.length }),
    ],
  );
  return { clinic, month, rows };
}
