import { z } from 'zod';
import { digest, id, parse, WorkflowError } from '../clinical/connected/shared.js';
import { audit, conflict, type Scope } from './ohip-visit.js';
import { paymentAttempts, paymentContext, recordFollowup, unplanned } from './ohip-payments.js';

const target = z.object({ noteId: id.toLowerCase(), batchId: id.toLowerCase() }).strict();
const plan = z
  .object({
    practiceId: id,
    nextDay: z.iso.date(),
    items: z
      .array(target)
      .min(1)
      .max(25)
      .refine((items) => new Set(items.map((row) => row.batchId + row.noteId)).size === items.length),
  })
  .strict();
const approved = plan.extend({
  approval: z.string().regex(/^[a-f0-9]{64}$/),
  confirmed: z.literal(true),
});

type Item = z.infer<typeof target> & {
  patient: string;
  day: string;
  file: string;
  position: number;
  awaiting: number;
  short: number;
  excess: number;
};

// Runs under the same clinician transaction lock as reports and individual
// follow-ups. Each selected row must still qualify at the time of confirmation.
export async function paymentPlan(s: Scope, raw: unknown) {
  const input = parse(z.union([plan, approved]), raw);
  if (input.practiceId !== s.clinic) conflict();
  if (input.nextDay < s.today) throw new WorkflowError(422, 'Choose today or a future follow-up date.');
  const { rows } = await s.tx.query<Item>(
    `${paymentAttempts}
    SELECT a."noteId", a."batchId", a.patient, a.day, a.file, a.position,
      CASE WHEN a.pending THEN a.billed ELSE 0 END::float8 AS awaiting,
      a.short::float8 AS short, a.excess::float8 AS excess
    FROM attempts a
    JOIN jsonb_to_recordset($6::jsonb) t("batchId" uuid, "noteId" uuid)
      ON t."batchId"=a."batchId" AND t."noteId"=a."noteId"
    WHERE ${unplanned}
    ORDER BY a."noteId", a."batchId"`,
    [s.actor.userId, s.clinic, s.today, '', 0, JSON.stringify(input.items)],
  );
  if (rows.length !== input.items.length) conflict();

  // Check each visit with the same chart and report guards as a single
  // inquiry. Lock visits in a consistent order before writing any of them.
  const entries = [];
  for (const { batchId, noteId } of rows) {
    const context = await paymentContext(s, { batchId, noteId });
    if (context.rows.length) conflict();
    entries.push({ batchId, claimId: context.claimId, patientId: context.v.src.p.id, stamp: context.stamp });
  }
  const approval = digest({
    actor: s.actor.userId,
    clinic: s.clinic,
    today: s.today,
    nextDay: input.nextDay,
    rows,
    entries,
  });
  if (!('approval' in input)) {
    await audit(s, 'plan-preview', s.clinic);
    return { approval, nextDay: input.nextDay, items: rows };
  }
  if (input.approval !== approval) conflict();
  for (const entry of entries) {
    await recordFollowup(s, entry, 'planned', input.nextDay, null);
  }
  return { scheduled: entries.length, nextDay: input.nextDay };
}
