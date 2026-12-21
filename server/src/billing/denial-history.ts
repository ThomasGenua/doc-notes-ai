import type { Executor } from '../db.js';

type Outcome = { code: string; status: string; reason: string | null; count: number };

// The last report supersedes earlier revisions of that submission. A corrected
// resubmission is a different attempt. Never expose partner free text.
export async function denialHistory(tx: Executor, physician: string, practice: string) {
  const { rows } = await tx.query<Outcome>(
    `WITH local_reports AS (
      SELECT DISTINCT ON (d.batch_id,d.claim_id) d.lines,d.reported_on
      FROM private.ohip_advice d JOIN private.ohip_reviews r
        ON r.claim_id=d.claim_id AND r.physician_id=d.physician_id
      WHERE d.physician_id=$1 AND r.practice_id=$2
      ORDER BY d.batch_id,d.claim_id,d.id DESC
    ), outcomes AS (
      SELECT l->>'feeCode' AS code, l->>'status' AS status,
        CASE WHEN l->>'status'='rejected' AND l->>'reason' ~ '^[A-Z0-9]{1,12}$' THEN l->>'reason' END AS reason
      FROM local_reports d CROSS JOIN LATERAL jsonb_array_elements(d.lines) l
      WHERE d.reported_on BETWEEN (now() AT TIME ZONE 'America/Toronto')::date-364 AND (now() AT TIME ZONE 'America/Toronto')::date
      UNION ALL
      SELECT l->>'code',l->>'status',NULL
      FROM private.visit_accounts a JOIN private.visit_account_events e
        ON e.account_id=a.id AND e.revision=a.revision
      CROSS JOIN LATERAL jsonb_array_elements(e.service_lines) l
      WHERE a.physician_id=$1 AND a.practice_id=$2 AND a.kind='claim' AND a.packet->>'model'='fee'
        AND e.stage IN ('paid','adjusted','rejected')
        AND (e.created_at AT TIME ZONE 'America/Toronto')::date BETWEEN
          (now() AT TIME ZONE 'America/Toronto')::date-364 AND (now() AT TIME ZONE 'America/Toronto')::date
    ) SELECT code,status,reason,count(*)::int AS count FROM outcomes
      GROUP BY code,status,reason ORDER BY code,count(*) DESC,reason`,
    [physician, practice],
  );
  const byCode = new Map<
    string,
    { code: string; total: number; rejected: number; reasons: { code: string; count: number }[] }
  >();
  for (const row of rows) {
    const entry = byCode.get(row.code) ?? { code: row.code, total: 0, rejected: 0, reasons: [] };
    entry.total += row.count;
    if (row.status === 'rejected') {
      entry.rejected += row.count;
      if (row.reason) entry.reasons.push({ code: row.reason, count: row.count });
    }
    byCode.set(row.code, entry);
  }
  return [...byCode.values()].filter((row) => row.rejected).sort((a, b) => b.rejected - a.rejected);
}
