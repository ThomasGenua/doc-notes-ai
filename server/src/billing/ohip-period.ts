import { z } from 'zod';
import { digest, id, parse, WorkflowError } from '../clinical/connected/shared.js';
import { audit, conflict, type Scope } from './ohip-visit.js';

const period = z.object({ practiceId: id, month: z.string().regex(/^20\d{2}-(0[1-9]|1[012])$/) }).strict();
const close = period.extend({ approval: z.string().regex(/^[0-9a-f]{64}$/), confirmed: z.literal(true) });
const money = z.int().min(0).max(999999999);
const entry = period.extend({
  confirmed: z.literal(true),
  paidOn: z.iso.date(),
  program: z.enum(['capitation', 'shadow', 'premium', 'incentive']),
  reference: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._/-]{1,48}$/),
  expected: money,
  actual: money,
});
const reverse = period.extend({ id, confirmed: z.literal(true) });
type Statement = {
  id: string;
  paidOn: string;
  program: string;
  reference: string;
  expected: number;
  actual: number;
};
type Cash = {
  first: number;
  adjustments: number;
  unmatched: number;
  openReports: number;
  deposits: number;
  allocated: number;
  variances: number;
  reversed: number;
};
type Cohort = {
  category: string;
  visits: number;
  minutes: number;
  billed: number;
  paid: number;
  pending: number;
  corrections: number;
  reviewed: number;
  reviewMs: number;
};

// Apply lag over the complete payment history BEFORE taking a reporting month.
// Deposit dates and advice dates are independent. Cross-month matches are valid.
async function cash(s: Scope, start: string) {
  const row = (
    await s.tx.query<Cash & { ledger: string }>(
      `
 WITH reports AS (
 SELECT d.id,d.claim_id,d.batch_id,d.reported_on,
 (SELECT sum((l->>'paidCents')::int) FROM jsonb_array_elements(d.lines) l) AS total,
 (SELECT x.deposit_id FROM private.ohip_allocations x WHERE x.advice_id=d.id AND x.physician_id=$1 AND NOT x.released) AS deposit
 FROM private.ohip_advice d JOIN private.ohip_reviews r ON r.claim_id=d.claim_id AND r.physician_id=$1
 WHERE d.physician_id=$1 AND r.practice_id=$2
 ), movement AS (
 SELECT *,lag(total) OVER(PARTITION BY batch_id,claim_id ORDER BY id) AS previous FROM reports
 ), activity AS (
 SELECT *,total-coalesce(previous,0) AS delta FROM movement WHERE reported_on >= $3::date AND reported_on < $3::date+interval '1 month'
 ), bank AS (
 SELECT * FROM private.ohip_deposits WHERE physician_id=$1 AND practice_id=$2 AND deposited_on >= $3::date AND deposited_on < $3::date+interval '1 month'
 )
 SELECT coalesce(sum(delta) FILTER(WHERE previous IS NULL),0)::float8 AS first,
 coalesce(sum(delta) FILTER(WHERE previous IS NOT NULL),0)::float8 AS adjustments,
 coalesce(sum(delta) FILTER(WHERE deposit IS NULL),0)::float8 AS unmatched,
 count(*) FILTER(WHERE deposit IS NULL AND delta<>0)::int AS "openReports",
 (SELECT coalesce(sum(actual_cents),0)::float8 FROM bank WHERE reversed_at IS NULL) AS deposits,
 (SELECT coalesce(sum(expected_cents),0)::float8 FROM bank WHERE reversed_at IS NULL) AS allocated,
 (SELECT count(*)::int FROM bank WHERE reversed_at IS NULL AND actual_cents<>expected_cents) AS variances,
 (SELECT count(*)::int FROM bank WHERE reversed_at IS NOT NULL) AS reversed,
 concat_ws('/',string_agg(concat_ws(':',id,deposit),',' ORDER BY id),
   (SELECT string_agg(concat_ws(':',id,reversed_at),',' ORDER BY id) FROM bank)) AS ledger
 FROM activity`,
      [s.actor.userId, s.clinic, start],
    )
  ).rows[0]!;
  return row;
}

async function activity(s: Scope, start: string) {
  // Use one slot per appointment. Include only the current claim total, which
  // carries forward settled lines on a partially rejected submission.
  return (
    await s.tx.query<Cohort & { ledger: string }>(
      `
 WITH visits AS (
 SELECT coalesce(nullif(btrim(a.appointment_type),''),'—') AS category, r.revision,
 CASE WHEN row_number() OVER(PARTITION BY a.id ORDER BY r.note_id)=1 THEN coalesce(a.duration_minutes,0) ELSE 0 END AS minutes,
 r.total_cents,r.paid_cents,c.status,r.carried_fee,
 (SELECT m.duration_ms FROM public.pilot_metric_events m WHERE m.physician_id=$1 AND m.event='note_approved'
  AND m.note_id=r.note_id ORDER BY m.created_at,m.id LIMIT 1) AS review
 FROM private.ohip_reviews r JOIN public.ohip_claims c ON c.id=r.claim_id AND c.physician_id=$1
 JOIN public.patient_notes n ON n.id=r.note_id AND n.physician_id=$1
 LEFT JOIN public.appointments a ON a.id=n.appointment_id AND a.patient_id=n.patient_id AND a.physician_id=$1
 WHERE r.physician_id=$1 AND r.practice_id=$2 AND r.service_day >= $3::date AND r.service_day < $3::date+interval '1 month'
 )
 SELECT category,count(*)::int AS visits,sum(minutes)::float8 AS minutes,
 sum(total_cents)::float8 AS billed,sum(paid_cents)::float8 AS paid,
 coalesce(sum(total_cents-carried_fee) FILTER(WHERE status='submitted'),0)::float8 AS pending,
 count(*) FILTER(WHERE status='rejected')::int AS corrections,
 count(review)::int AS reviewed,coalesce(sum(review),0)::float8 AS "reviewMs",
 string_agg(revision::text,',' ORDER BY revision) AS ledger
 FROM visits GROUP BY category ORDER BY category`,
      [s.actor.userId, s.clinic, start],
    )
  ).rows;
}

// What fraction of comparable outstanding billed dollars had a first report
// paying them within 30 days? Include unpaid and rejected observations as zeros.
// Cohorts have a full 30 days of follow-up. Compare independent historical halves.
export function forecast(samples: { age: number; delay: number | null; billed: number; paid: number }[]) {
  const balances = new Map<number, number>();
  for (const sample of samples)
    if (sample.delay === null) balances.set(sample.age, (balances.get(sample.age) ?? 0) + sample.billed);
  const ordered = [...samples].sort((a, b) => a.age - b.age);
  return [...balances]
    .sort(([a], [b]) => a - b)
    .map(([from, balance]) => {
      const history = ordered.filter(
        (r) => r.billed > 0 && r.age >= from + 30 && (r.delay === null || r.delay > from),
      );
      function estimate(rows: typeof history) {
        const billed = rows.reduce((n, r) => n + r.billed, 0);
        return Math.round(
          (balance *
            rows.reduce(
              (n, r) => n + (r.delay != null && r.delay <= from + 30 ? Math.min(r.paid, r.billed) : 0),
              0,
            )) /
            billed,
        );
      }
      const half = Math.floor(history.length / 2);
      const range =
        half < 5
          ? null
          : [estimate(history.slice(0, half)), estimate(history.slice(half))].sort((a, b) => a - b);
      return { from, balance, samples: history.length, range, estimate: range ? estimate(history) : null };
    });
}

async function outlook(s: Scope) {
  const { rows } = await s.tx.query<{ age: number; delay: number | null; billed: number; paid: number }>(
    `
 SELECT $3::date-t.day AS age, d.reported_on-t.day AS delay,
 (SELECT sum((l->>'feeCents')::int)::float8 FROM jsonb_array_elements(a.payload->'items') l) AS billed,
 (SELECT coalesce(sum((l->>'paidCents')::int),0)::float8 FROM jsonb_array_elements(d.lines) l) AS paid
 FROM private.ohip_attempts a JOIN private.ohip_reviews r ON a.claim_id=r.claim_id AND r.physician_id=$1
 JOIN public.ohip_claim_batches b ON b.id=a.batch_id AND b.physician_id=$1 AND b.status='submitted'
 CROSS JOIN LATERAL (SELECT (b.submitted_at AT TIME ZONE 'America/Toronto')::date AS day) t
 LEFT JOIN LATERAL (SELECT lines,reported_on FROM private.ohip_advice WHERE claim_id=a.claim_id AND batch_id=a.batch_id AND physician_id=$1 ORDER BY id LIMIT 1) d ON true
 WHERE a.physician_id=$1 AND r.practice_id=$2 AND t.day BETWEEN $3::date-365 AND $3::date`,
    [s.actor.userId, s.clinic, s.today],
  );
  return forecast(rows);
}

export async function periodAction(s: Scope, action: string, raw: unknown) {
  const { practiceId, month } = parse(period.strip(), raw);
  if (practiceId !== s.clinic) conflict();
  const start = month + '-01',
    owner = s.actor.userId;
  if (start > s.today) throw new WorkflowError(422, 'Choose the current or an earlier month.');
  if (action === 'statement') {
    const b = parse(entry, raw);
    if (b.paidOn > s.today || b.paidOn.slice(0, 7) !== month || (!b.expected && !b.actual))
      throw new WorkflowError(422, 'Check the statement date and amounts.');
    const saved = await s.tx.query(
      `INSERT INTO private.ohip_statements(physician_id,practice_id,paid_on,program,reference,expected,actual)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
      [owner, s.clinic, b.paidOn, b.program, b.reference, b.expected, b.actual],
    );
    if (!saved.rowCount)
      throw new WorkflowError(409, 'This program and reference have already been recorded.');
    await audit(s, 'statement', saved.rows[0]!.id);
    return { saved: true };
  }
  if (action === 'reverse-statement') {
    const b = parse(reverse, raw);
    const saved = await s.tx.query(
      `UPDATE private.ohip_statements SET reversed_at=now() WHERE physician_id=$1 AND practice_id=$2
    AND id=$3 AND reversed_at IS NULL AND paid_on >= $4::date AND paid_on < $4::date+interval '1 month'`,
      [owner, s.clinic, b.id, start],
    );
    if (!saved.rowCount) conflict();
    await audit(s, action, b.id);
    return { saved: true };
  }
  const body = action === 'close-period' ? parse(close, raw) : parse(period, raw);
  const args = [owner, s.clinic, start];
  const { rows: statements } = await s.tx.query<Statement>(
    `SELECT id,paid_on AS "paidOn",program,reference,expected,actual FROM private.ohip_statements
  WHERE physician_id=$1 AND practice_id=$2 AND paid_on >= $3::date AND paid_on < $3::date+interval '1 month' AND reversed_at IS NULL ORDER BY paid_on,id`,
    args,
  );
  const programs = ['capitation', 'premium', 'shadow', 'incentive'].map((program) => {
    const entries = statements.filter((r) => r.program === program);
    return {
      program,
      expected: entries.reduce((n, r) => n + r.expected, 0),
      actual: entries.reduce((n, r) => n + r.actual, 0),
    };
  });
  const { ledger, ...bank } = await cash(s, start);
  const cohorts = await activity(s, start);
  const visits = cohorts.map(({ ledger: _, ...row }) => row);
  const summary = {
    month,
    bank,
    programs,
    services: visits.reduce(
      (sum, r) => ({
        billed: sum.billed + r.billed,
        paid: sum.paid + r.paid,
        pending: sum.pending + r.pending,
        corrections: sum.corrections + r.corrections,
        visits: sum.visits + r.visits,
      }),
      { billed: 0, paid: 0, pending: 0, corrections: 0, visits: 0 },
    ),
  };
  const history = (
    await s.tx.query(
      `SELECT version,reviewed_at AS "reviewedAt",fingerprint,snapshot FROM private.ohip_period_reviews
  WHERE physician_id=$1 AND practice_id=$2 AND month_start=$3 ORDER BY version DESC LIMIT 12`,
      args,
    )
  ).rows;
  const fingerprint = digest({
    owner,
    practiceId,
    summary,
    ledger,
    statements,
    versions: cohorts.map((r) => r.ledger),
  });
  const version = (history[0]?.version ?? 0) + 1;
  const approval = digest({ fingerprint, version });
  const current = history[0]?.fingerprint === fingerprint;
  if ('approval' in body) {
    if (body.approval !== approval || current || month === s.today.slice(0, 7)) conflict();
    await s.tx.query(
      `INSERT INTO private.ohip_period_reviews(physician_id,practice_id,month_start,version,snapshot,fingerprint)
      VALUES($1,$2,$3,$4,$5,$6)`,
      [...args, version, JSON.stringify(summary), fingerprint],
    );
    await audit(s, 'close-period', s.clinic);
    return { version };
  }
  await audit(s, 'period', s.clinic);
  return {
    summary,
    visits,
    statements,
    approval,
    current,
    history,
    today: s.today,
    forecast: await outlook(s),
  };
}
