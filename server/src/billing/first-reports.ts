import type { Executor } from '../db.js';

type FirstReport = {
  channel: 'ohip' | 'partner';
  status: 'pending' | 'paid' | 'adjusted' | 'rejected';
  paidCents: number | null;
};

// The board already holds the current cumulative balance. Preserve the first
// recorded decision separately, even after a replacement file or request.
// Acknowledgement alone is not a decision. A single rejected line counts.
export async function firstReports(tx: Executor, physician: string, practice: string, notes: string[]) {
  const reports = new Map<string, FirstReport>();
  if (!notes.length) return reports;
  const { rows } = await tx.query<FirstReport & { note_id: string }>(
    `WITH local_first AS (
       SELECT DISTINCT ON (r.note_id) r.note_id,d.lines
       FROM private.ohip_reviews r
       JOIN private.ohip_attempts a ON a.claim_id=r.claim_id AND a.physician_id=r.physician_id
       JOIN public.ohip_claim_batches b ON b.id=a.batch_id AND b.physician_id=a.physician_id
       LEFT JOIN private.ohip_advice d ON d.batch_id=a.batch_id AND d.claim_id=a.claim_id
         AND d.physician_id=a.physician_id
       WHERE r.physician_id=$1 AND r.practice_id=$2 AND r.note_id=ANY($3::uuid[])
         AND b.submitted_at IS NOT NULL
       ORDER BY r.note_id,b.submitted_at,b.id,d.id
     ), partner_first AS (
       SELECT DISTINCT ON (a.note_id) a.note_id,e.stage,e.service_lines,e.paid_cents,
         (a.packet->>'amount')::int AS requested
       FROM private.visit_accounts a JOIN private.visit_account_events e ON e.account_id=a.id
       WHERE a.physician_id=$1 AND a.practice_id=$2 AND a.note_id=ANY($3::uuid[])
         AND a.kind='claim' AND a.packet->>'model'='fee'
         AND e.stage IN ('submitted','paid','adjusted','rejected')
       ORDER BY a.note_id,a.created_at,a.id,(e.stage='submitted'),e.revision
     )
     SELECT note_id,'ohip' AS channel,
       CASE WHEN lines IS NULL THEN 'pending'
            WHEN lines @> '[{"status":"rejected"}]' THEN 'rejected'
            WHEN lines @> '[{"status":"adjusted"}]' THEN 'adjusted'
            ELSE 'paid' END AS status,
       (SELECT sum((l->>'paidCents')::int)::int FROM jsonb_array_elements(lines) l) AS "paidCents"
     FROM local_first
     UNION ALL
     SELECT note_id,'partner',
       CASE WHEN stage='submitted' THEN 'pending'
            WHEN stage='rejected' OR service_lines @> '[{"status":"rejected"}]' THEN 'rejected'
            WHEN stage='paid' AND paid_cents=requested THEN 'paid'
            ELSE 'adjusted' END,
       CASE WHEN stage<>'submitted' THEN paid_cents END
     FROM partner_first`,
    [physician, practice, notes],
  );
  for (const { note_id, ...report } of rows) reports.set(note_id, report);
  return reports;
}
