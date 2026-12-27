import { z } from 'zod';
import { id, parse } from '../clinical/connected/shared.js';
import { due, paymentAttempts, recentRejection, unplanned, upcoming, variance } from './ohip-payments.js';
import { audit, conflict, type Scope } from './ohip-visit.js';

const practice = z.object({ practiceId: id }).strict();
const list = practice.extend({
  filter: z.enum(['open', 'unmatched', 'ambiguous', 'resolved']).default('open'),
  offset: z.int().min(0).max(10000000).default(0),
});
const review = practice.extend({
  lineId: id,
  version: z.int().nonnegative(),
  stage: z.enum(['checking', 'resolved', 'reopened']),
  confirmed: z.literal(true),
});

// Imported reports use a separate matching workflow. Do not add amounts from
// these exceptions to manually posted payments, or expose identity fields.
const exceptions = `exceptions AS (
  SELECT l.id AS "lineId",l.service_date AS "serviceDate",l.fee_code AS "feeCode",
    l.match_status AS match,l.submitted_cents AS "submittedCents",l.paid_cents AS "paidCents",
    r.kind,r.period,r.received_at AS "receivedAt",l.source_position AS "position",
    coalesce(v.version,0) AS version,coalesce(v.stage,'new') AS stage
  FROM private.ohip_report_practices p
  JOIN public.ohip_remittances r ON r.id=p.remittance_id AND r.physician_id=$1 AND r.imported_by=$1
  JOIN public.ohip_remittance_lines l ON l.remittance_id=r.id AND l.physician_id=$1
  LEFT JOIN LATERAL (
    SELECT version,stage FROM private.ohip_line_reviews
    WHERE line_id=l.id AND physician_id=$1 ORDER BY version DESC LIMIT 1
  ) v ON true
  WHERE p.physician_id=$1 AND p.practice_id=$2
    AND l.claim_id IS NULL AND l.match_status IN ('unmatched','ambiguous')
)`;

export async function recovery(s: Scope, raw: unknown) {
  if (parse(practice, raw).practiceId !== s.clinic) conflict();
  // Revisions contain the full cumulative payment. Measure changes relative
  // to the previous entry, even when it predates this seven-day window.
  const { rows } = await s.tx.query(
    `${paymentAttempts}, ${exceptions}, aging AS (
      SELECT CASE WHEN age>=90 THEN 90 WHEN age>=60 THEN 60 WHEN age>=30 THEN 30 ELSE 0 END AS "minAge",
        count(*)::int AS count,coalesce(sum(billed) FILTER (WHERE pending),0) AS awaiting,
        sum(short) AS short,sum(excess) AS excess
      FROM attempts WHERE ${variance} GROUP BY 1
    ), patterns AS (
      SELECT line->>'feeCode' AS "feeCode",line->>'reason' AS reason,
        count(DISTINCT claim_id)::int AS claims,max(reported) AS latest
      FROM attempts CROSS JOIN LATERAL jsonb_array_elements(outcomes) line
      WHERE ${recentRejection}
      GROUP BY 1,2 HAVING count(DISTINCT claim_id)>=2
      ORDER BY claims DESC,latest DESC,1,2 LIMIT 10
    ), changes AS (
      SELECT d.created_at, paid.cents, prior.cents AS previous
      FROM attempts a
      JOIN private.ohip_advice d ON d.batch_id=a."batchId" AND d.claim_id=a.claim_id AND d.physician_id=$1
      CROSS JOIN LATERAL (
        SELECT sum((l->>'paidCents')::int) AS cents FROM jsonb_array_elements(d.lines) l
      ) paid
      LEFT JOIN LATERAL (
        SELECT (SELECT sum((l->>'paidCents')::int) FROM jsonb_array_elements(old.lines) l) AS cents
        FROM private.ohip_advice old WHERE old.batch_id=d.batch_id AND old.claim_id=d.claim_id
          AND old.physician_id=$1 AND old.id<d.id ORDER BY old.id DESC LIMIT 1
      ) prior ON true
      WHERE (d.created_at AT TIME ZONE 'America/Toronto')::date BETWEEN $3::date-6 AND $3::date
    )
    SELECT
      (SELECT coalesce(jsonb_agg(a ORDER BY "minAge"),'[]'::jsonb) FROM aging a) AS aging,
      (SELECT coalesce(jsonb_agg(p ORDER BY claims DESC,latest DESC,"feeCode",reason),'[]'::jsonb) FROM patterns p) AS patterns,
      (SELECT jsonb_build_object(
        'unplanned',count(*) FILTER (WHERE ${unplanned}),
        'due',count(*) FILTER (WHERE ${due}),
        'upcoming',count(*) FILTER (WHERE ${upcoming})
      ) FROM attempts) AS "followUps",
      (SELECT jsonb_build_object(
        'unmatched',count(*) FILTER (WHERE stage<>'resolved' AND match='unmatched'),
        'ambiguous',count(*) FILTER (WHERE stage<>'resolved' AND match='ambiguous'),
        'resolved',count(*) FILTER (WHERE stage='resolved')
      ) FROM exceptions) AS imports,
      jsonb_build_object('from',$3::date-6,
        'first',coalesce(sum(cents) FILTER (WHERE previous IS NULL),0),
        'increase',coalesce(sum(greatest(cents-previous,0)),0),
        'decrease',coalesce(sum(greatest(previous-cents,0)),0)) AS week
    FROM changes`,
    [s.actor.userId, s.clinic, s.today, '', 0],
  );
  await audit(s, 'recovery', s.clinic);
  return { ...rows[0], today: s.today };
}

export async function remittanceLines(s: Scope, raw: unknown) {
  const { practiceId, filter, offset } = parse(list, raw);
  if (practiceId !== s.clinic) conflict();
  const { rows } = await s.tx.query(
    `WITH ${exceptions}, selected AS (
      SELECT * FROM exceptions WHERE CASE WHEN $3='resolved' THEN stage='resolved'
        ELSE stage<>'resolved' AND ($3='open' OR match=$3) END
    )
    SELECT count(*)::int AS count,
      (SELECT coalesce(jsonb_agg(page ORDER BY "receivedAt","position","lineId"),'[]'::jsonb) FROM (
        SELECT e.*, (SELECT coalesce(jsonb_agg(jsonb_build_object('stage',h.stage,'at',h.recorded_at)
          ORDER BY h.version DESC),'[]'::jsonb)
          FROM private.ohip_line_reviews h WHERE h.line_id=e."lineId" AND h.physician_id=$1) AS history
        FROM selected e ORDER BY "receivedAt","position","lineId" LIMIT 25 OFFSET $4
      ) page) AS items FROM selected`,
    [s.actor.userId, s.clinic, filter, offset],
  );
  await audit(s, 'remittance-lines', s.clinic);
  return rows[0];
}

export async function reviewLine(s: Scope, raw: unknown) {
  const { practiceId, lineId, version, stage } = parse(review, raw);
  if (practiceId !== s.clinic) conflict();
  const result = await s.tx.query(
    `WITH ${exceptions}
    INSERT INTO private.ohip_line_reviews(line_id,physician_id,version,stage)
    SELECT "lineId",$1,version+1,$5 FROM exceptions
    WHERE "lineId"=$3 AND version=$4 AND CASE $5
      WHEN 'reopened' THEN stage='resolved'
      WHEN 'checking' THEN stage IN ('new','reopened')
      WHEN 'resolved' THEN stage<>'resolved' END
    ON CONFLICT DO NOTHING`,
    [s.actor.userId, s.clinic, lineId, version, stage],
  );
  if (result.rowCount !== 1) conflict();
  await s.tx.query(
    `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,new_values)
      VALUES ($1,$1,'update','ohip_remittance_lines',$2,$3::jsonb)`,
    [s.actor.userId, lineId, JSON.stringify({ event: 'review-line', stage, version: version + 1 })],
  );
  return { stage, version: version + 1 };
}
