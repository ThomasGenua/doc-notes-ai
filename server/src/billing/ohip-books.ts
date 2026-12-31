import { z } from 'zod';
import { simulateFees } from './fee-probe.js';
import { digest, id, parse, WorkflowError } from '../clinical/connected/shared.js';
import { bookSummary, readBook, readImport, scheduleFor, type FeeWindow } from './ohip-schedule.js';
import { audit, conflict, type Scope } from './ohip-visit.js';

const approval = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .optional();
const replacement = z.union([
  z.object({ schedule: z.unknown(), approve: approval }).strict(),
  z
    .object({
      restore: z
        .string()
        .regex(/^[1-9]\d{0,18}$/)
        .refine((v) => v.length < 19 || v <= '9223372036854775807'),
      approve: approval,
    })
    .strict(),
]);

// Pair periods by start date. Moving a start date is a removal and an
// addition. Changes to non-price rules also require review.
export function compareBooks(before: FeeWindow[], after: FeeWindow[]) {
  const periods = new Set([...before, ...after].map((w) => w.from));
  return [...periods]
    .sort()
    .map((from) => {
      const old = before.find((w) => w.from === from);
      const next = after.find((w) => w.from === from);
      const oldCodes = new Map(old?.codes.map((c) => [c.code, c]));
      const newCodes = new Map(next?.codes.map((c) => [c.code, c]));
      const rules = (w: FeeWindow | undefined) =>
        w && {
          through: w.through,
          source: w.source,
          initial: w.initial,
          resubmitDays: w.resubmitDays,
          diagnoses: w.diagnoses,
          rejections: w.rejections,
        };
      const changes = [];
      for (const code of new Set([...oldCodes.keys(), ...newCodes.keys()])) {
        const a = oldCodes.get(code),
          b = newCodes.get(code);
        if (a && b && digest(a) === digest(b)) continue;
        changes.push({
          code,
          kind: !a ? 'added' : !b ? 'removed' : 'changed',
          previous: a?.unitCents ?? null,
          next: b?.unitCents ?? null,
        });
      }
      return {
        from,
        through: next?.through ?? null,
        previousThrough: old?.through ?? null,
        rulesChanged: !old || !next || digest(rules(old)) !== digest(rules(next)),
        changes,
      };
    })
    .filter((p) => p.rulesChanged || p.changes.length);
}

// Reprice each current line once, including the accepted part of old mixed attempts.
// Draft corrections replace rejected lines. Variable prices stay out of the estimate.
async function impact(s: Scope, next: FeeWindow[]) {
  const { rows } = await s.tx.query<{ day: string; code: string; units: number; count: number }>(
    `
 WITH fees AS (
   SELECT r.service_day AS day,l AS item FROM private.ohip_reviews r
   JOIN public.ohip_claims c ON c.id=r.claim_id AND c.physician_id=$1
   CROSS JOIN LATERAL jsonb_array_elements(c.items) l
   WHERE r.physician_id=$1 AND r.practice_id=$2
   UNION ALL
   SELECT (l->>'serviceDate')::date,l FROM private.ohip_reviews r
   JOIN public.ohip_claims c ON c.id=r.claim_id AND c.physician_id=$1
   JOIN private.ohip_attempts a ON a.claim_id=r.claim_id AND a.physician_id=$1
   JOIN LATERAL (SELECT lines FROM private.ohip_advice d WHERE d.batch_id=a.batch_id AND d.claim_id=a.claim_id AND d.physician_id=$1 ORDER BY id DESC LIMIT 1) d ON true
   CROSS JOIN LATERAL jsonb_array_elements(a.payload->'items') WITH ORDINALITY lines(l,i)
   WHERE r.physician_id=$1 AND r.practice_id=$2 AND a.batch_id IS DISTINCT FROM c.batch_id
     AND d.lines->(i::int-1)->>'status'<>'rejected'
 )
 SELECT day,item->>'feeCode' AS code,sum((item->>'services')::int)::float8 AS units,count(*)::int AS count
 FROM fees GROUP BY 1,2 ORDER BY 1,2`,
    [s.actor.userId, s.clinic],
  );
  const index = (windows: FeeWindow[]) =>
    windows.map((w) => ({
      from: w.from,
      through: w.through,
      rates: new Map(w.codes.map((c) => [c.code, c.unitCents])),
    }));
  const prior = index(s.book.windows),
    proposed = index(next);
  let changed = 0,
    unknown = 0,
    delta = 0;
  for (const { day, code, units, count } of rows) {
    const rate = (list: typeof prior) => list.find((w) => w.from <= day && w.through >= day)?.rates.get(code);
    const a = rate(prior),
      b = rate(proposed);
    if (a == null || b == null) unknown += count;
    else if (a !== b) {
      changed += count;
      delta += (b - a) * units;
    }
  }
  return { changed, unknown, delta };
}
export async function feeBooks(s: Scope, action: string, raw: unknown) {
  const { actor, clinic, tx, book } = s;
  if (action === 'books') {
    const { offset = 0 } = parse(z.object({ offset: z.int().min(0).max(10000000).optional() }).strict(), raw);
    const history = (
      await tx.query(
        `SELECT b.id::text AS version,b.created_at AS installed,
      jsonb_array_length(b.schedule) AS periods,b.schedule->0->>'source' AS source
      FROM private.ohip_books b WHERE physician_id=$1 AND practice_id=$2
      ORDER BY b.id DESC LIMIT 11 OFFSET $3`,
        [actor.userId, clinic, offset],
      )
    ).rows;
    return { versions: history.slice(0, 10), older: history.length > 10 };
  }
  const body = parse(replacement, raw);
  const prior = 'restore' in body ? await readBook(tx, actor.userId, clinic, body.restore) : null;
  if (prior && (!prior.version || prior.version === book.version)) conflict();
  const imp = readImport('restore' in body ? prior?.windows : body.schedule, book.version, clinic);
  const estimate = await impact(s, imp.windows);
  const hash = digest({ estimate, preview: imp.hash, actor: actor.userId, restore: prior?.version });
  if (!body.approve)
    return {
      ...bookSummary({ version: book.version, windows: imp.windows }),
      hash,
      estimate,
      checksum: digest(imp.windows),
      differences: compareBooks(book.windows, imp.windows),
    };
  if (body.approve !== hash) conflict();
  const pending = await tx.query(
    `SELECT 1 FROM private.ohip_reviews r
    JOIN public.ohip_claims c ON c.id=r.claim_id AND r.physician_id=c.physician_id
    WHERE r.physician_id=$1 AND r.practice_id=$2 AND c.status='batched' LIMIT 1`,
    [actor.userId, clinic],
  );
  if (pending.rowCount)
    throw new WorkflowError(409, 'Record the upload or withdraw pending files before changing rates.');
  await tx.query('INSERT INTO private.ohip_books(physician_id,practice_id,schedule) VALUES($1,$2,$3)', [
    actor.userId,
    clinic,
    JSON.stringify(imp.windows),
  ]);
  await audit(s, prior ? 'restore-book' : 'book', clinic);
  return { saved: true };
}

const code = z.string().regex(/^[A-Z]\d{3}[A-Z]$/);
const version = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine((v) => v.length < 19 || v <= '9223372036854775807');
const checksum = z.string().regex(/^[0-9a-f]{64}$/);
const proposal = z.union([
  z.object({ schedule: z.array(z.unknown()), checksum }).strict(),
  z.object({ restore: version, checksum }).strict(),
]);
export const bookComparison = z.object({ practiceId: id, version: version.nullable(), proposal }).strict();

export async function proposedBook(s: Scope, b: z.infer<typeof bookComparison>) {
  if (b.practiceId !== s.clinic || b.version !== s.book.version) conflict();
  const input = b.proposal;
  let source: unknown;
  if ('restore' in input) {
    const prior = await readBook(s.tx, s.actor.userId, s.clinic, input.restore);
    if (!prior.version || prior.version === s.book.version) conflict();
    source = prior.windows;
  } else source = input.schedule;
  const { windows } = readImport(source, s.book.version, s.clinic);
  if (digest(windows) !== input.checksum) conflict();
  return { windows, version: null };
}

const probe = bookComparison.partial({ proposal: true }).extend({
  day: z.iso.date(),
  code: code.optional(),
  phrase: z.int().min(0).max(19).default(0), // Up to ten phrases per book.
  base: code.optional(),
});

export async function feeProbe(s: Scope, raw: unknown) {
  const b = parse(probe, raw);
  if (b.practiceId !== s.clinic || b.version !== s.book.version) conflict();
  const current = scheduleFor(s.book, b.day);
  const proposed = b.proposal
    ? scheduleFor(await proposedBook(s, { ...b, proposal: b.proposal }), b.day)
    : undefined;
  return simulateFees(current, proposed, b, !!b.proposal);
}
