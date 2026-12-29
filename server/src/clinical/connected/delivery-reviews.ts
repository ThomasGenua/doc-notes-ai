import { z } from 'zod';
import type { Actor } from '../../db.js';
import { practiceTransaction } from './practice-work.js';
import { digest, id, parse, WorkflowError, type Tx } from './shared.js';

const page = z
  .object({
    filter: z.enum(['recent', 'open', 'reviewed']).default('recent'),
    offset: z.int().min(0).max(1000000).default(0),
    attemptId: id.optional(),
  })
  .strict();
const review = z
  .object({
    id,
    patientId: id,
    snapshot: z.string().length(64),
    confirmed: z.literal(true),
    decision: z.enum(['retry', 'reached', 'unnecessary', 'reopen']),
    due: z.iso.date().optional(),
  })
  .strict()
  .refine((b) => (b.decision === 'retry') === !!b.due);

type Attempt = {
  at: string;
  channel: string;
  kind: string;
  overdue: boolean;
  id: string;
  patientId: string;
  name: string;
  delivery: string;
  state: string;
  revision: number;
  due: string | null;
  decision: string | null;
};
const signature = (actor: Actor, row: Attempt) =>
  digest([actor.userId, row.id, row.patientId, row.name, row.delivery, row.state, row.revision, row.due]);

// The safety inbox calls this same owner-bound projection. An open failure
// has no age limit. A reviewed failure stays available for a correction.
const attempts = `SELECT a.attempt_id AS id,a.patient_id AS "patientId",concat_ws(' ',p.first_name,p.last_name) AS name,
 a.attempted_at AS at,a.kind,a.channel,a.state,a.delivery,a.revision,a.decision,a.due_on::text AS due,
 coalesce(a.due_on<public.clinic_today(),false) AS overdue
 FROM private.delivery_attempts() a JOIN public.patients p ON p.id=a.patient_id AND p.physician_id=$1`;

export async function contactHistory(actor: Actor, raw: unknown = {}) {
  const { filter, offset, attemptId } = parse(page, raw);
  return practiceTransaction(actor, async (tx) => {
    const result = (
      await tx.query<{
        items: (Attempt & { history: Array<{ decision: string; revision: number; due: string | null }> })[];
        today: string;
        latest: string;
        total: number;
        pending: number;
        overdue: number;
      }>(
        `WITH all_rows AS MATERIALIZED (${attempts}), matches AS MATERIALIZED (
      SELECT * FROM all_rows WHERE CASE
       WHEN $2::uuid IS NOT NULL THEN id=$2
       WHEN $3='open' THEN due IS NOT NULL
       WHEN $3='reviewed' THEN decision IN ('reached','unnecessary')
       ELSE at>now()-interval '30 days' END
    ), page AS (
      SELECT * FROM matches
      ORDER BY due NULLS LAST,at DESC,id LIMIT 25 OFFSET $4
    )
    SELECT public.clinic_today()::text AS today,(public.clinic_today()+30)::text AS latest,
      (SELECT count(*)::int FROM matches) AS total,
      (SELECT count(*)::int FROM all_rows WHERE due IS NOT NULL) AS pending,
      (SELECT count(*)::int FROM all_rows WHERE overdue) AS overdue,
      coalesce((SELECT jsonb_agg(to_jsonb(m)||jsonb_build_object('history',coalesce((
        SELECT jsonb_agg(h ORDER BY h.revision DESC) FROM (
          SELECT revision,decision,delivery,due_on::text AS due,recorded_at AS at
          FROM private.delivery_reviews r WHERE r.physician_id=$1 AND r.attempt_id=m.id AND r.patient_id=m."patientId"
          ORDER BY revision DESC LIMIT 5
        ) h
      ),'[]'::jsonb)) ORDER BY m.due NULLS LAST,m.at DESC,m.id) FROM page m),'[]'::jsonb) AS items`,
        [actor.userId, attemptId ?? null, filter, offset],
      )
    ).rows[0]!;
    const patients = [...new Set(result.items.map((item) => item.patientId))];
    if (patients.length)
      await tx.query(
        `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,patient_id)
       SELECT $1,$1,'view','clinic_delivery',p.id FROM public.patients p WHERE p.physician_id=$1 AND p.id=ANY($2::uuid[])`,
        [actor.userId, patients],
      );
    return {
      ...result,
      offset,
      more: offset + result.items.length < result.total,
      items: result.items.map((item) => ({ ...item, snapshot: signature(actor, item) })),
    };
  });
}

const conflict = () => new WorkflowError(409, 'Refresh the current delivery and review the chart again.');
async function lockAttempt(tx: Tx, actor: Actor, attempt: string, patient: string) {
  // Serialize two windows reviewing the same attempt, including the first write.
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    'delivery-review:' + actor.userId + ':' + attempt,
  ]);
  return (
    await tx.query<Attempt & { today: string; latest: string }>(
      `SELECT a.*,public.clinic_today()::text AS today,(public.clinic_today()+30)::text AS latest
     FROM (${attempts}) a WHERE a.id=$2 AND a."patientId"=$3`,
      [actor.userId, attempt, patient],
    )
  ).rows[0];
}

export async function reviewDelivery(actor: Actor, raw: unknown) {
  const b = parse(review, raw);
  return practiceTransaction(actor, async (tx) => {
    const row = await lockAttempt(tx, actor, b.id, b.patientId);
    if (
      !row ||
      !['failed', 'bounced'].includes(row.delivery) ||
      b.snapshot !== signature(actor, row) ||
      (row.due === null) !== (b.decision === 'reopen')
    )
      throw conflict();
    if (b.due && (b.due < row.today || b.due > row.latest))
      throw new WorkflowError(400, 'Choose today or a date in the next 30 days.');
    const next = row.revision + 1;
    const saved = await tx.query(
      `INSERT INTO private.delivery_reviews(physician_id,patient_id,attempt_id,revision,delivery,decision,due_on)
       SELECT $1,$2,$3,$4,$5,$6,$7 FROM private.delivery_attempts() a
       WHERE a.attempt_id=$3 AND a.patient_id=$2 AND a.delivery=$5 AND a.revision+1=$4
       ON CONFLICT DO NOTHING RETURNING revision`,
      [actor.userId, b.patientId, b.id, next, row.delivery, b.decision, b.due ?? null],
    );
    if (!saved.rowCount) throw conflict();
    await tx.query(
      `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
       VALUES($1,$1,'update','delivery_reviews',$2,$3,$4::jsonb)`,
      [actor.userId, b.id, b.patientId, JSON.stringify({ decision: b.decision, revision: next })],
    );
    return { saved: true };
  });
}
