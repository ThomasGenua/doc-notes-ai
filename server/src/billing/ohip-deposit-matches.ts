import type { Executor } from '../db.js';

// Advice replaces an attempt, so sum deltas across *all* attempts. A reversal,
// unmatched adjustment or disputed bank amount disqualifies the entire match.
export async function depositMatches(tx: Executor, owner: string, practice: string, notes: string[]) {
  if (!notes.length) return new Map<string, { matched: boolean; movements: number }>();
  const { rows } = await tx.query<{ note: string; matched: boolean; movements: number }>(
    `WITH paid AS (
 SELECT d.id,d.claim_id,d.batch_id,r.note_id,r.paid_cents,
  (SELECT sum((l->>'paidCents')::int) FROM jsonb_array_elements(d.lines) l) AS total
 FROM private.ohip_reviews r JOIN private.ohip_advice d ON d.physician_id=r.physician_id AND d.claim_id=r.claim_id
 WHERE r.physician_id=$1 AND r.practice_id=$2 AND r.note_id=ANY($3::uuid[])
 ), changes AS (
 SELECT *,total-lag(total,1,0::bigint) OVER(PARTITION BY batch_id,claim_id ORDER BY id) AS delta FROM paid
 )
 SELECT c.note_id AS note,count(*)::int AS movements,
  (count(DISTINCT c.claim_id)=1 AND count(DISTINCT c.id)=count(*) AND sum(c.delta)=max(c.paid_cents)
   AND bool_and(b.id IS NOT NULL AND x.delta_cents=c.delta AND b.actual_cents=b.expected_cents)) AS matched
 FROM changes c
 LEFT JOIN private.ohip_allocations x ON x.advice_id=c.id AND x.physician_id=$1 AND NOT x.released
 LEFT JOIN private.ohip_deposits b ON b.id=x.deposit_id AND b.physician_id=$1 AND b.practice_id=$2 AND b.reversed_at IS NULL
 WHERE c.delta<>0 GROUP BY c.note_id`,
    [owner, practice, notes],
  );
  return new Map(rows.map(({ note, ...v }) => [note, v]));
}
