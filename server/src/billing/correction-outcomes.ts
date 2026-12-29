import type { Executor } from '../db.js';
type Sample = {
  note: string;
  code: string;
  reason: string;
  fee: number;
  paid: number | null;
  change: 'fee' | 'diagnosis' | 'quantity' | 'rate' | 'other' | null;
  current: boolean;
};
export function modelCorrections(rows: Sample[]) {
  const results = new Map<
    string,
    {
      code: string;
      reason: string;
      sample: number;
      success: number;
      change: Sample['change'];
      estimate: number;
    }
  >();
  const history = new Map<string, Sample[]>();
  const key = (r: Sample) => r.code + '/' + r.reason;
  for (const r of rows) {
    if (!r.change || r.paid === null || !r.fee) continue;
    const cohort = history.get(key(r)) ?? [];
    cohort.push(r);
    history.set(key(r), cohort);
  }
  for (const r of rows) {
    if (!r.current || r.fee <= 0) continue;
    const cohort = (history.get(key(r)) ?? []).filter((s) => s.note !== r.note);
    if (cohort.length < 5) continue;
    const paid = cohort.filter((s) => Number(s.paid) > 0);
    const changes = paid.map((s) => s.change);
    const change =
      changes.find((c) => changes.filter((v) => v === c).length > Math.max(2, paid.length / 2)) ?? null;
    const yieldRate = paid.reduce((n, s) => n + Math.min(1, Number(s.paid) / s.fee), 0) / cohort.length;
    results.set(r.note, {
      code: r.code,
      reason: r.reason,
      sample: cohort.length,
      success: paid.length,
      change,
      estimate: Math.round(r.fee * yieldRate),
    });
  }
  return results;
}
// Match a rejection to the next adjudicated attempt on the same claim.
// Exclude mixed submissions. Only the most recent advice per attempt counts.
export async function correctionOutcomes(tx: Executor, physician: string, clinic: string, notes: string[]) {
  if (!notes.length) return modelCorrections([]);
  const { rows } = await tx.query<Sample>(
    `WITH attempts AS (
 SELECT r.note_id AS note,a.batch_id,c.batch_id AS current_batch,a.payload->'items' AS items,d.lines,d.reported_on,
 lead(a.payload->'items') OVER seq AS following,lead(d.lines) OVER seq AS outcome
 FROM private.ohip_reviews r JOIN private.ohip_attempts a ON a.claim_id=r.claim_id AND a.physician_id=$1
 JOIN public.ohip_claims c ON c.id=r.claim_id AND c.physician_id=$1
 JOIN public.ohip_claim_batches b ON b.id=a.batch_id AND b.physician_id=$1
 LEFT JOIN LATERAL (SELECT lines,reported_on FROM private.ohip_advice WHERE physician_id=$1 AND claim_id=a.claim_id AND batch_id=a.batch_id ORDER BY id DESC LIMIT 1) d ON true
 WHERE r.physician_id=$1 AND r.practice_id=$2 AND b.submitted_at IS NOT NULL
 WINDOW seq AS (PARTITION BY r.claim_id ORDER BY b.submitted_at,b.id)
 ) SELECT note,items->0->>'feeCode' AS code,lines->0->>'reason' AS reason,(items->0->>'feeCents')::int AS fee,
 (outcome->0->>'paidCents')::int AS paid,
 CASE WHEN following IS NULL THEN NULL
 WHEN items->0->>'feeCode' IS DISTINCT FROM following->0->>'feeCode' THEN 'fee'
 WHEN items->0->>'diagnosticCode' IS DISTINCT FROM following->0->>'diagnosticCode' THEN 'diagnosis'
 WHEN items->0->>'services' IS DISTINCT FROM following->0->>'services' THEN 'quantity'
 WHEN items->0->>'feeCents' IS DISTINCT FROM following->0->>'feeCents' THEN 'rate' ELSE 'other' END AS change,
 (note=ANY($3::uuid[]) AND batch_id=current_batch AND following IS NULL) AS current
 FROM attempts WHERE jsonb_array_length(items)=1 AND jsonb_array_length(lines)=1
 AND lines->0->>'status'='rejected' AND lines->0->>'reason' ~ '^[A-Z0-9]{1,12}$'
 AND ((following IS NULL AND note=ANY($3::uuid[])) OR (jsonb_array_length(following)=1 AND jsonb_array_length(outcome)=1 AND reported_on BETWEEN public.clinic_today()-364 AND public.clinic_today()))`,
    [physician, clinic, notes],
  );
  return modelCorrections(rows);
}
