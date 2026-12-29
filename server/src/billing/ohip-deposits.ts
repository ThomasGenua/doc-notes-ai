import { z } from 'zod';
import { digest, id, parse, WorkflowError } from '../clinical/connected/shared.js';
import { audit, conflict, type Scope } from './ohip-visit.js';

const reason = z.string().trim().min(1).max(160);
const post = z
  .object({
    reference: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/),
    day: z.iso.date(),
    actual: z.int().min(-999999999999).max(999999999999),
    reason: reason.optional(),
    reports: z
      .array(z.string().regex(/^[0-9a-f]{64}$/))
      .min(1)
      .max(100),
    confirmed: z.literal(true),
  })
  .strict();
const reverse = z.object({ id, reason, confirmed: z.literal(true) }).strict();

type Movement = { advice: string; delta: number; reversals: number };
type Report = { reference: string; day: string; entries: Movement[] };

// Each advice replaces a whole attempt. Compute changes BEFORE excluding
// allocated reports. Otherwise a later adjustment would pay the full fee again.
async function unmatched(s: Scope) {
  const result = await s.tx.query<Report>(
    `
    WITH paid AS (
      SELECT a.id,a.reported_on,a.reference,a.batch_id,a.claim_id,
        (SELECT sum((line->>'paidCents')::int) FROM jsonb_array_elements(a.lines) line) AS total
      FROM private.ohip_advice a
      JOIN private.ohip_reviews r ON r.claim_id=a.claim_id AND r.physician_id=a.physician_id
      WHERE a.physician_id=$1 AND r.practice_id=$2
    ), movements AS (
      SELECT *,total-lag(total,1,0::bigint) OVER(PARTITION BY batch_id,claim_id ORDER BY id) AS delta
      FROM paid
    ), allocations AS (
      SELECT advice_id,count(*) AS reversals,bool_or(NOT released) AS active
      FROM private.ohip_allocations WHERE physician_id=$1 GROUP BY advice_id
    )
    SELECT reference,reported_on AS day,
        jsonb_agg(jsonb_build_object('advice',id::text,'delta',delta,
          'reversals',coalesce(x.reversals,0)) ORDER BY id) AS entries
    FROM movements m LEFT JOIN allocations x ON x.advice_id=m.id
    WHERE delta<>0 AND x.active IS NOT TRUE
    GROUP BY reported_on,reference ORDER BY reported_on,reference LIMIT 501`,
    [s.actor.userId, s.clinic],
  );
  return result.rows.map((r) => ({
    ...r,
    // A reversed match requires a fresh review even if the amounts did not change.
    key: digest({ report: r, physician: s.actor.userId, practice: s.clinic }),
    count: r.entries.length,
    amount: r.entries.reduce((sum, e) => sum + e.delta, 0),
  }));
}

export async function deposits(s: Scope, action: string, raw: unknown) {
  const { tx, actor, clinic } = s;
  if (action === 'reverse-deposit') {
    const body = parse(reverse, raw);
    const result = await tx.query(
      `UPDATE private.ohip_deposits SET reversed_at=now(),reversal_reason=$4
       WHERE id=$1 AND physician_id=$2 AND practice_id=$3 AND reversed_at IS NULL`,
      [body.id, actor.userId, clinic, body.reason],
    );
    if (!result.rowCount) conflict();
    await tx.query(
      'UPDATE private.ohip_allocations SET released=true WHERE deposit_id=$1 AND physician_id=$2',
      [body.id, actor.userId],
    );
    await audit(s, 'reverse-deposit', body.id);
    return { reversed: true };
  }
  if (action === 'deposits') {
    const { offset = 0, statement = false } = parse(
      z
        .object({ offset: z.int().min(0).max(10000000).optional(), statement: z.boolean().optional() })
        .strict(),
      raw,
    );
    const reports = await unmatched(s);
    const history = (
      await tx.query(
        `
      SELECT d.id,d.reference,d.deposited_on AS day,d.actual_cents::float8 AS actual,
        d.expected_cents::float8 AS expected,d.variance_reason AS reason,
        d.reversal_reason AS reversal,d.reversed_at AS reversed,
        (SELECT coalesce(jsonb_agg(line ORDER BY line.day,line.reference),'[]'::jsonb) FROM (
          SELECT a.reference,a.reported_on AS day,sum(x.delta_cents) AS amount,count(*) AS count
          FROM private.ohip_allocations x
          JOIN private.ohip_advice a ON a.id=x.advice_id AND a.physician_id=x.physician_id
          WHERE x.deposit_id=d.id AND x.physician_id=$1
          GROUP BY a.reference,a.reported_on
        ) line) AS reports
      FROM private.ohip_deposits d WHERE d.physician_id=$1 AND d.practice_id=$2
      ORDER BY d.created_at DESC,d.id LIMIT 26 OFFSET $3`,
        [actor.userId, clinic, offset],
      )
    ).rows;
    const totals = (
      await tx.query(
        `
      SELECT coalesce(sum(actual_cents),0)::float8 AS actual,coalesce(sum(expected_cents),0)::float8 AS expected,
        count(*) FILTER(WHERE actual_cents<>expected_cents)::int AS differences
      FROM private.ohip_deposits WHERE physician_id=$1 AND practice_id=$2 AND reversed_at IS NULL`,
        [actor.userId, clinic],
      )
    ).rows[0];
    // Keep the imported statement local. The history page alone cannot rule
    // out an older posting. Include only the fields needed for comparison.
    const active = statement
      ? (
          await tx.query(
            `SELECT reference,deposited_on::text AS day,actual_cents::float8 AS actual
       FROM private.ohip_deposits
       WHERE physician_id=$1 AND practice_id=$2 AND reversed_at IS NULL
       ORDER BY created_at DESC,id LIMIT 10001`,
            [actor.userId, clinic],
          )
        ).rows
      : undefined;
    await audit(s, 'open', clinic);
    return {
      today: s.today,
      ...(active && {
        statement: {
          scope: digest([actor.userId, clinic]),
          posted: active.slice(0, 10000),
          truncated: active.length > 10000,
        },
      }),
      totals,
      more: reports.length > 500,
      history: history.slice(0, 25),
      older: history.length > 25,
      reports: reports
        .slice(0, 500)
        .map(({ key, reference, day, count, amount }) => ({ key, reference, day, count, amount })),
    };
  }
  const body = parse(post, raw);
  const selected = new Set(body.reports);
  const reports = (await unmatched(s)).slice(0, 500).filter((r) => selected.has(r.key));
  if (reports.length !== body.reports.length) conflict();
  const expected = reports.reduce((n, r) => n + r.amount, 0);
  if (body.day > s.today || reports.some((r) => r.day > body.day))
    throw new WorkflowError(422, 'Check the deposit and report dates.');
  if (!Number.isSafeInteger(expected) || (expected !== body.actual) !== !!body.reason)
    throw new WorkflowError(422, 'Explain any difference between the bank and report totals.');
  const record = (
    await tx.query<{ id: string }>(
      `
    INSERT INTO private.ohip_deposits(physician_id,practice_id,reference,deposited_on,actual_cents,expected_cents,variance_reason)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
      [actor.userId, clinic, body.reference, body.day, body.actual, expected, body.reason ?? null],
    )
  ).rows[0];
  if (!record) throw new WorkflowError(409, 'This deposit reference is already in use.');
  await tx.query(
    `
    INSERT INTO private.ohip_allocations(deposit_id,physician_id,advice_id,delta_cents)
    SELECT $1,$2,advice,delta FROM jsonb_to_recordset($3::jsonb) AS e(advice bigint,delta bigint)`,
    [record.id, actor.userId, JSON.stringify(reports.flatMap((r) => r.entries))],
  );
  await audit(s, 'deposit', record.id);
  return { id: record.id, expected };
}
