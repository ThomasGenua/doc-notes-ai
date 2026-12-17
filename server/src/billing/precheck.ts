import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Actor } from '../db.js';
import { practiceTransaction } from '../clinical/connected/practice-work.js';
import { id, parse, WorkflowError } from '../clinical/connected/shared.js';
import { accountAction } from './visit-accounts.js';
import { billingSource, inspect, practiceBilling } from './visit-review.js';

const cursor = z.object({ at: z.iso.datetime(), id }).strict();
const review = z.object({ after: cursor.optional() }).strict();
const confirmation = z
  .object({
    approved: z.literal(true),
    day: z.iso.date(),
    items: z
      .array(z.object({ id, hash: z.string().length(64), requestId: id }).strict())
      .min(1)
      .max(20)
      .refine(
        (rows) =>
          new Set(rows.map((r) => r.id)).size === rows.length &&
          new Set(rows.map((r) => r.requestId)).size === rows.length,
      ),
  })
  .strict();
const fields = {
  code: '',
  diagnosis: '',
  referring: '',
  model: 'fee' as const,
  amount: 0,
  units: 1,
  description: '',
};
const tomorrow = "((now() AT TIME ZONE 'America/Toronto')::date+1)";

export async function eligibilityBatch(actor: Actor, action: string, raw: unknown) {
  if (action === 'tomorrow') {
    const { after } = parse(review, raw);
    return practiceTransaction(actor, async (tx) => {
      const access = await practiceBilling(tx, actor);
      if (!access) throw new WorkflowError(403, 'Ontario practice membership required.');
      const c = access.contract;
      const day = (await tx.query(`SELECT ${tomorrow} AS day`)).rows[0]!.day;
      const rows = (
        await tx.query<{ id: string; at: Date }>(
          `SELECT a.id,a.scheduled_at AS at FROM public.appointments a
       JOIN public.patients p ON p.id=a.patient_id AND p.physician_id=a.physician_id AND p.archived_at IS NULL
       WHERE a.physician_id=$1 AND (a.scheduled_at AT TIME ZONE 'America/Toronto')::date=$2
        AND a.status IN ('scheduled','confirmed') AND ($3::timestamptz IS NULL OR (a.scheduled_at,a.id)>($3,$4))
       ORDER BY a.scheduled_at,a.id LIMIT 21`,
          [actor.userId, day, after?.at ?? null, after?.id ?? null],
        )
      ).rows;
      const items = [];
      for (const row of rows.slice(0, 20)) {
        const source = await billingSource(tx, actor, { id: row.id, kind: 'eligibility' });
        const preview = inspect(source, 'eligibility', fields);
        const prior = (
          await tx.query(
            `SELECT id,stage FROM private.visit_accounts WHERE physician_id=$1 AND practice_id=$2 AND appointment_id=$3 AND kind='eligibility' AND source_hash=$4`,
            [actor.userId, access.clinic.id, row.id, preview.hash],
          )
        ).rows[0];
        items.push({
          id: row.id,
          at: row.at,
          patient: preview.patient,
          ending: source.patient.healthNumber.slice(-4),
          dob: preview.dob,
          hash: preview.hash,
          issues: preview.issues,
          requestId: prior?.id ?? randomUUID(),
          stage: prior?.stage ?? null,
        });
      }
      await tx.query(
        `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,new_values) VALUES($1,$1,'view','visit_accounts',$2::jsonb)`,
        [actor.userId, JSON.stringify({ day, checks: items.length })],
      );
      return {
        day,
        items,
        partner: c?.name,
        direct: !!(c?.endpoint && c.tokenEnv && process.env[c.tokenEnv]),
        next: rows.length > 20 ? rows[19] : null,
      };
    });
  }
  if (action !== 'check-cards') throw new WorkflowError(400, 'Unknown card check action.');
  const b = parse(confirmation, raw);
  // Each disclosure is committed by the ordinary release path before I/O.
  // Preserve per-request identifiers across ambiguous failures and retries.
  const results = [];
  for (const item of b.items) {
    try {
      const input = { id: item.id, kind: 'eligibility' as const, fields };
      const current = await practiceTransaction(actor, async (tx) => {
        const source = await billingSource(tx, actor, input);
        const c = source.contract;
        if (
          !c?.endpoint ||
          !c.tokenEnv ||
          !process.env[c.tokenEnv] ||
          !['scheduled', 'confirmed'].includes(source.record.status)
        )
          return false;
        const preview = inspect(source, 'eligibility', fields);
        const prior = (
          await tx.query(
            `SELECT id,stage FROM private.visit_accounts WHERE physician_id=$1 AND appointment_id=$2 AND kind='eligibility' AND source_hash=$3`,
            [actor.userId, item.id, preview.hash],
          )
        ).rows[0];
        return (
          preview.day === b.day &&
          preview.hash === item.hash &&
          !preview.issues.length &&
          (!prior || (prior.id === item.requestId && prior.stage === 'prepared')) &&
          !!(await tx.query(`SELECT 1 WHERE ${tomorrow}=$1::date`, [b.day])).rowCount
        );
      });
      if (!current) throw new WorkflowError(409, 'Refresh tomorrow’s appointments.');
      const prepared = await accountAction(actor, 'prepare', {
        ...input,
        ...item,
        approved: true,
        evidence: [],
      });
      if (!('id' in prepared) || prepared.id !== item.requestId)
        throw new WorkflowError(409, 'Refresh the billing board.');
      const receipt = await accountAction(actor, 'send', { id: item.requestId });
      results.push({ id: item.id, stage: 'stage' in receipt ? receipt.stage : 'unconfirmed' });
    } catch (error) {
      if (
        !(error instanceof WorkflowError) &&
        !(error instanceof Error && 'code' in error && error.code === '23505')
      )
        throw error;
      results.push({
        id: item.id,
        stage: error instanceof WorkflowError && error.status === 502 ? 'unconfirmed' : 'review',
      });
    }
  }
  return { results };
}
