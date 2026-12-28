import type { Executor } from '../db.js';
import type { Agreement } from './visit-review.js';

type Series = {
  channel: 'partner' | 'ohip';
  code: string;
  total: number;
  rejected: number;
  reason: string | null;
};
type Candidate = { channel: Series['channel']; code: string; amount: number };

// Descriptive first-response rate, with a 95% Wilson interval. Keep even zero
// rejections visible once there is enough history. No prediction of dollar loss.
export function screenService(item: Candidate, series: Series | undefined) {
  if (
    !series ||
    series.total < 10 ||
    series.channel !== item.channel ||
    series.code !== item.code ||
    !Number.isSafeInteger(item.amount) ||
    item.amount <= 0
  )
    return null;
  const { total: n, rejected: k, reason } = series,
    p = k / n,
    z = 1.96,
    denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom,
    half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return {
    ...item,
    total: n,
    rejected: k,
    reason,
    percent: Math.round(100 * p),
    low: Math.max(0, Math.floor(100 * (center - half))),
    high: Math.min(100, Math.ceil(100 * (center + half))),
  };
}

export async function claimScreen(
  tx: Executor,
  physician: string,
  practice: string,
  agreement: Agreement | undefined,
  notes: string[],
) {
  const byNote = new Map<string, NonNullable<ReturnType<typeof screenService>>[]>();
  if (!notes.length) return byNote;
  const params = [
    physician,
    practice,
    agreement?.partner ?? null,
    agreement?.account ?? null,
    agreement?.claimProtocol ?? null,
  ];
  // Only original unsent fee-for-service claims. No corrections, shadow billing,
  // duplicate destinations or invoices. Acknowledgements alone are not outcomes.
  const candidates = await tx.query<Candidate & { note: string }>(
    `
  SELECT r.note_id AS note,'ohip' AS channel,item->>'feeCode' AS code,(item->>'feeCents')::int AS amount
  FROM private.ohip_reviews r JOIN public.ohip_claims c ON c.id=r.claim_id AND c.physician_id=r.physician_id AND c.note_id=r.note_id
  CROSS JOIN LATERAL jsonb_array_elements(c.items) item
  WHERE r.physician_id=$1 AND r.practice_id=$2 AND r.note_id=ANY($6::uuid[]) AND c.status IN ('draft','ready') AND c.batch_id IS NULL
  AND NOT EXISTS (SELECT FROM private.ohip_attempts a WHERE a.claim_id=c.id AND a.physician_id=$1)
  UNION ALL
  SELECT a.note_id,'partner',l->>'code',(l->>'amount')::int
  FROM private.visit_accounts a CROSS JOIN LATERAL jsonb_array_elements(coalesce(a.packet->'services',jsonb_build_array(a.packet))) l
  WHERE a.physician_id=$1 AND a.practice_id=$2 AND a.note_id=ANY($6::uuid[]) AND a.stage='prepared'
  AND a.kind='claim' AND a.packet->>'model'='fee' AND NOT a.packet?'corrects'
  AND a.packet->>'partner'=$3 AND a.packet->>'account'=$4 AND (a.packet->>'protocol' IS NULL OR a.packet->>'protocol'=$5)`,
    [...params, notes],
  );
  if (!candidates.rows.length) return byNote;
  const history = await tx.query<Series>(
    `WITH direct AS (
  SELECT DISTINCT ON (r.note_id) r.note_id,d.lines,d.reported_on
  FROM private.ohip_reviews r JOIN private.ohip_attempts a ON a.claim_id=r.claim_id AND a.physician_id=r.physician_id
  JOIN public.ohip_claim_batches b ON b.id=a.batch_id AND b.physician_id=a.physician_id
  LEFT JOIN private.ohip_advice d ON d.batch_id=a.batch_id AND d.claim_id=a.claim_id AND d.physician_id=a.physician_id
  WHERE r.physician_id=$1 AND r.practice_id=$2 AND b.submitted_at IS NOT NULL
  ORDER BY r.note_id,b.submitted_at,b.id,d.id
 ), partner AS (
  SELECT DISTINCT ON(a.note_id) a.note_id,a.packet,e.stage,e.service_lines,(e.created_at AT TIME ZONE 'America/Toronto')::date AS reported_on
  FROM private.visit_accounts a JOIN private.visit_account_events e ON e.account_id=a.id
  WHERE a.physician_id=$1 AND a.practice_id=$2 AND a.kind='claim' AND a.packet->>'model'='fee' AND NOT a.packet?'corrects'
  AND a.packet->>'partner'=$3 AND a.packet->>'account'=$4 AND (a.packet->>'protocol' IS NULL OR a.packet->>'protocol'=$5)
  AND e.stage IN ('paid','adjusted','rejected')
  ORDER BY a.note_id,a.created_at,a.id,e.revision
 ), outcomes AS (
  SELECT 'ohip' AS channel,note_id,reported_on,l->>'feeCode' AS code,l->>'status'='rejected' AS rejected,
    CASE WHEN l->>'status'='rejected' AND l->>'reason' ~ '^[A-Z0-9]{1,12}$' THEN l->>'reason' END AS reason
  FROM direct CROSS JOIN LATERAL jsonb_array_elements(lines) l
  UNION ALL
  SELECT 'partner',note_id,reported_on,l->>'code',coalesce(l->>'status',stage)='rejected',NULL
  FROM partner CROSS JOIN LATERAL jsonb_array_elements(coalesce(service_lines,jsonb_build_array(packet))) l
 ), unique_fees AS (
  SELECT channel,note_id,code,bool_or(rejected) AS rejected,min(reason) AS reason FROM outcomes
  WHERE reported_on BETWEEN (now() AT TIME ZONE 'America/Toronto')::date-364 AND (now() AT TIME ZONE 'America/Toronto')::date
  AND code=ANY($6::text[]) AND NOT (note_id=ANY($7::uuid[]))
  GROUP BY channel,note_id,code
 ) SELECT channel,code,count(*)::int AS total,count(*) FILTER(WHERE rejected)::int AS rejected,
 mode() WITHIN GROUP(ORDER BY reason) AS reason FROM unique_fees GROUP BY channel,code`,
    [...params, candidates.rows.map((r) => r.code), notes],
  );
  for (const { note, ...item } of candidates.rows) {
    const score = screenService(
      item,
      history.rows.find((s) => s.code === item.code && s.channel === item.channel),
    );
    if (score) byNote.set(note, [...(byNote.get(note) ?? []), score]);
  }
  return byNote;
}
