import { z } from 'zod';
import { digest, id, parse, WorkflowError } from '../clinical/connected/shared.js';
import { audit, conflict, getVisit, type Scope } from './ohip-visit.js';
import { outcomeLine } from './ohip-schedule.js';

const request = z
  .object({
    filter: z
      .enum([
        'open',
        'due',
        'awaiting',
        'short',
        'excess',
        'tracked',
        'closed',
        'all',
        'variance',
        'unplanned',
        'upcoming',
      ])
      .default('open'),
    practiceId: id.optional(),
    maxAge: z.int().min(0).max(36500).optional(),
    pattern: outcomeLine
      .pick({ feeCode: true, reason: true })
      .extend({ reason: outcomeLine.shape.reason.min(1) })
      .optional(),
    search: z.string().trim().max(100).default(''),
    minAge: z.int().min(0).max(36500).default(0),
    offset: z.int().min(0).max(10000000).default(0),
  })
  .strict();

// The collapsed ledger still needs to surface follow-ups outside the selected
// service dates. Start with tracked attempts only, without reading service lines.
export async function paymentReminders(s: Pick<Scope, 'tx' | 'actor' | 'clinic' | 'today'>) {
  const result = await s.tx.query<{ count: number }>(
    `
    WITH latest AS (
      SELECT DISTINCT ON (batch_id,claim_id) batch_id,claim_id,next_day,advice_id
      FROM private.ohip_followups WHERE physician_id=$1 AND practice_id=$2
      ORDER BY batch_id,claim_id,id DESC
    )
    SELECT count(*)::int AS count FROM latest f
    JOIN public.ohip_claims c ON c.id=f.claim_id AND c.physician_id=$1
    JOIN public.patients p ON p.id=c.patient_id AND p.physician_id=$1 AND p.archived_at IS NULL
    WHERE f.next_day<=$3::date OR EXISTS (
      SELECT 1 FROM private.ohip_advice d
      WHERE d.batch_id=f.batch_id AND d.claim_id=f.claim_id AND d.physician_id=$1
        AND d.id>coalesce(f.advice_id,0)
    )`,
    [s.actor.userId, s.clinic, s.today],
  );
  return result.rows[0]!.count;
}

// Start at the immutable attempt, not the current claim. Rejected lines may have
// been replaced in another file. Compare accepted fees one by one, before
// summing, so an overpayment cannot hide a shortfall on the same claim.
// Common input for the ledger, dashboard and its drill-downs. The first five
// parameters are physician, practice, Toronto day, search and minimum age.
export const paymentAttempts = `
    WITH attempts AS (
      SELECT a.claim_id,d.lines AS outcomes,d.reported_on AS reported,r.note_id AS "noteId",a.batch_id AS "batchId",a.position,b.file_name AS file,
        a.payload->'items'->0->>'serviceDate' AS day,
        concat_ws(' ',p.first_name,p.last_name) AS patient,
        (b.submitted_at AT TIME ZONE 'America/Toronto')::date AS submitted,
        $3::date-(b.submitted_at AT TIME ZONE 'America/Toronto')::date AS age,
        d.reference AS report,d.id IS NULL AS pending,
        m.billed,m.paid,m.short,m.excess,m.rejected,
        f.stage,f.next_day AS "nextDay",
        f.id IS NOT NULL AND f.advice_id IS DISTINCT FROM d.id AS changed,
        coalesce(f.stage='closed' AND f.advice_id IS NOT DISTINCT FROM d.id,false) AS closed
      FROM private.ohip_attempts a
      JOIN private.ohip_reviews r ON r.claim_id=a.claim_id AND r.physician_id=a.physician_id
      JOIN public.ohip_claim_batches b ON b.id=a.batch_id AND b.physician_id=a.physician_id
      JOIN private.ohip_acknowledgements k ON k.batch_id=a.batch_id AND k.physician_id=a.physician_id AND k.kind='submitted'
      JOIN public.ohip_claims c ON c.id=r.claim_id AND c.physician_id=r.physician_id AND c.note_id=r.note_id
      JOIN public.patients p ON p.id=c.patient_id AND p.physician_id=c.physician_id AND p.archived_at IS NULL
      LEFT JOIN LATERAL (
        SELECT id,lines,reference,reported_on FROM private.ohip_advice
        WHERE batch_id=a.batch_id AND claim_id=a.claim_id AND physician_id=$1 ORDER BY id DESC LIMIT 1
      ) d ON true
      LEFT JOIN LATERAL (
        SELECT id,stage,next_day,advice_id FROM private.ohip_followups
        WHERE batch_id=a.batch_id AND claim_id=a.claim_id AND physician_id=$1 AND practice_id=$2 ORDER BY id DESC LIMIT 1
      ) f ON true
      CROSS JOIN LATERAL (
        SELECT sum(billed) AS billed,sum(paid) AS paid,
          sum(CASE WHEN state<>'rejected' THEN greatest(billed-paid,0) ELSE 0 END) AS short,
          sum(CASE WHEN state<>'rejected' THEN greatest(paid-billed,0) ELSE 0 END) AS excess,
          sum(CASE WHEN state='rejected' THEN billed ELSE 0 END) AS rejected,
          bool_or(strpos(lower(fee),lower($4))>0 OR strpos(lower(reason),lower($4))>0) AS matched
        FROM (
          SELECT (item->>'feeCents')::int AS billed,item->>'feeCode' AS fee,
            (response->>'paidCents')::int AS paid,response->>'status' AS state,response->>'reason' AS reason
          FROM jsonb_array_elements(a.payload->'items') WITH ORDINALITY lines(item,ordinal)
          CROSS JOIN LATERAL (SELECT d.lines->(ordinal::int-1) AS response) outcome
        ) fees
      ) m
      WHERE a.physician_id=$1 AND r.practice_id=$2 AND b.status='submitted'
        AND (b.submitted_at AT TIME ZONE 'America/Toronto')::date <= $3::date-$5::int
        AND ($4='' OR m.matched OR strpos(lower(concat_ws(' ',p.first_name,p.last_name,b.file_name,k.reference)),lower($4))>0
          OR EXISTS (SELECT 1 FROM private.ohip_followups u WHERE u.physician_id=$1 AND u.practice_id=$2
            AND u.batch_id=a.batch_id AND u.claim_id=a.claim_id AND strpos(lower(u.reference),lower($4))>0)
          OR EXISTS (SELECT 1 FROM private.ohip_advice d2 WHERE d2.physician_id=$1
            AND d2.batch_id=a.batch_id AND d2.claim_id=a.claim_id AND strpos(lower(d2.reference),lower($4))>0))
    )`;
export const recentRejection = `reported BETWEEN $3::date-364 AND $3::date AND line->>'status'='rejected'`;
export const variance = `pending OR short>0 OR excess>0`;
export const unplanned = `stage IS NULL AND (${variance})`;
export const due = `"nextDay"<=$3::date OR changed`;
export const upcoming = `"nextDay">$3::date AND NOT changed`;

export async function payments(s: Scope, raw: unknown) {
  const { filter, search, offset, minAge, maxAge, pattern, practiceId } = parse(request, raw);
  if (practiceId && practiceId !== s.clinic) conflict();
  const { rows } = await s.tx.query(
    `${paymentAttempts}, selected AS (
      SELECT * FROM attempts WHERE CASE $6
        WHEN 'open' THEN NOT closed AND (pending OR short>0 OR excess>0 OR stage IS NOT NULL)
        WHEN 'due' THEN ${due}
        WHEN 'unplanned' THEN ${unplanned}
        WHEN 'upcoming' THEN ${upcoming}
        WHEN 'tracked' THEN stage IS NOT NULL AND NOT closed
        WHEN 'closed' THEN closed
        WHEN 'awaiting' THEN pending
        WHEN 'short' THEN short>0
        WHEN 'excess' THEN excess>0
        WHEN 'all' THEN true
        WHEN 'variance' THEN ${variance}
      END
      AND ($8::int IS NULL OR age<=$8)
      AND ($9::text IS NULL OR EXISTS (
        SELECT FROM jsonb_array_elements(outcomes) line WHERE ${recentRejection}
          AND line->>'feeCode'=$9 AND line->>'reason'=$10::text
      ))
    )
    SELECT count(*)::int AS count,coalesce(sum(billed) FILTER (WHERE pending),0)::float8 AS awaiting,
      coalesce(sum(short),0)::float8 AS short,coalesce(sum(excess),0)::float8 AS excess,
      (SELECT coalesce(jsonb_agg(to_jsonb(page)-'claim_id'-'outcomes'-'reported'),'[]'::jsonb) FROM (
        SELECT * FROM selected ORDER BY
          CASE WHEN $6='unplanned' THEN submitted END,
          CASE WHEN $6='unplanned' THEN CASE WHEN pending THEN billed ELSE short+excess END END DESC,
          changed DESC,("nextDay"<=$3::date) DESC NULLS LAST,
          "nextDay",submitted,"batchId",position LIMIT 25 OFFSET $7
      ) page) AS items
    FROM selected`,
    [
      s.actor.userId,
      s.clinic,
      s.today,
      search,
      minAge,
      filter,
      offset,
      maxAge ?? null,
      pattern?.feeCode ?? null,
      pattern?.reason ?? null,
    ],
  );
  await audit(s, 'payments', s.clinic);
  return { ...rows[0], today: s.today, reminders: await paymentReminders(s) };
}

const target = z.object({ noteId: id, batchId: id }).strict();
const current = target.extend({ stamp: z.string().regex(/^[a-f0-9]{64}$/), confirmed: z.literal(true) });
const reference = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/);
const logEntry = z.discriminatedUnion('stage', [
  current.extend({ stage: z.literal('planned'), nextDay: z.iso.date() }),
  current.extend({ stage: z.literal('sent'), nextDay: z.iso.date(), reference }),
  current.extend({ stage: z.literal('closed') }),
]);
export const report = current.extend({
  day: z.iso.date(),
  reference: z.string().trim().min(1).max(100),
  lines: z.array(outcomeLine).min(1).max(99),
});

export async function paymentContext(s: Scope, raw: unknown) {
  const { noteId, batchId } = parse(target.passthrough(), raw);
  const v = await getVisit(s, noteId);
  const attempt = v.history.find((a) => a.id === batchId);
  if (!v.row || !attempt?.submitted || attempt.decision !== 'submitted') conflict();
  const { rows } = await s.tx.query(
    `
    SELECT f.id::text,f.stage,f.next_day AS "nextDay",f.reference,f.created_at AS recorded,
      d.reference AS report
    FROM private.ohip_followups f LEFT JOIN private.ohip_advice d ON d.id=f.advice_id AND d.physician_id=f.physician_id
    WHERE f.physician_id=$1 AND f.practice_id=$2 AND f.batch_id=$3 AND f.claim_id=$4
    ORDER BY f.id DESC`,
    [s.actor.userId, s.clinic, batchId, v.row.id],
  );
  const latest = attempt.advice[0];
  const stamp = digest({ visit: v.stamp, batchId, latest, entry: rows[0]?.id });
  return { v, claimId: v.row.id, attempt, stamp, rows };
}

export async function payment(s: Scope, action: string, raw: unknown) {
  const input = action === 'payment' ? null : parse(logEntry, raw);
  const { batchId, noteId } = input ?? parse(target, raw);
  const { v, claimId, attempt, stamp, rows } = await paymentContext(s, raw);
  const patientId = v.src.p.id;
  if (!input) {
    await audit(s, 'payment', claimId, patientId);
    return {
      stamp,
      today: s.today,
      patient: v.src.p.first_name + ' ' + v.src.p.last_name,
      file: attempt.name,
      day: attempt.items[0]!.serviceDate,
      upload: attempt.reference,
      items: attempt.items.map(({ feeCode, feeCents, services }) => ({ feeCode, feeCents, services })),
      advice: attempt.advice,
      history: rows.map(({ id: _, ...entry }) => entry),
    };
  }
  if (input.stamp !== stamp) conflict();
  const nextDay = input.stage === 'closed' ? null : input.nextDay;
  const ref = input.stage === 'sent' ? input.reference : null;
  if (nextDay && nextDay < s.today) throw new WorkflowError(422, 'Choose today or a future follow-up date.');
  if (
    ref &&
    [v.src.patient.healthNumber, v.row?.health_number].some((n) => n && ref.replace(/\D/g, '').includes(n))
  )
    throw new WorkflowError(422, 'Keep health numbers out of inquiry references.');
  const latest = attempt.advice[0];
  if (
    input.stage === 'closed' &&
    (!rows.length || (rows[0].stage === 'closed' && rows[0].report === (latest?.reference ?? null)))
  )
    conflict();
  await recordFollowup(s, { batchId, claimId, patientId }, input.stage, nextDay, ref);
  return { saved: true };
}

export async function recordFollowup(
  s: Scope,
  { batchId, claimId, patientId }: { batchId: string; claimId: string; patientId: string },
  stage: z.infer<typeof logEntry>['stage'],
  nextDay: string | null,
  ref: string | null,
) {
  await s.tx.query(
    `
    INSERT INTO private.ohip_followups(physician_id,practice_id,batch_id,claim_id,stage,next_day,reference,advice_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,(SELECT id FROM private.ohip_advice
      WHERE physician_id=$1 AND batch_id=$3 AND claim_id=$4 ORDER BY id DESC LIMIT 1))`,
    [s.actor.userId, s.clinic, batchId, claimId, stage, nextDay, ref],
  );
  await audit(s, 'follow-up-' + stage, claimId, patientId);
}
