import { z } from 'zod';
import type { Actor } from '../db.js';
import { id, parse, WorkflowError } from '../clinical/connected/shared.js';
import { practiceTransaction } from '../clinical/connected/practice-work.js';
import { practiceBilling } from './visit-review.js';
import { roster } from './visit-board.js';

const ref = (pattern: RegExp) =>
  z
    .string()
    .regex(pattern)
    .refine((s) => !/\d{10}/.test(s));
const positive = z.int().min(1).max(99999);
const day = z.iso.date().regex(/^20/);
const line = z
  .object({
    visit: ref(/^V-[A-F0-9]{4,16}$/),
    member: ref(/^M-[A-F0-9]{4,16}$/),
    date: day,
    model: z.enum(['FFS', 'FHO', 'FHN']),
    line: positive,
    revision: positive,
    code: z.string().regex(/^[A-Z]\d{3}[A-Z]$/),
    units: z.int().min(1).max(99),
    billed_cents: z.int().positive().max(999999999),
    paid_cents: z.int().min(0).max(999999999),
    outcome: z.enum(['rejected', 'adjusted', 'paid', 'void']),
    remit: ref(/^R-[A-F0-9]{4,16}$/).or(z.literal('')),
  })
  .strict()
  .refine((s) => {
    if (s.outcome === 'paid') return s.paid_cents === s.billed_cents;
    return s.outcome === 'adjusted' || (!s.paid_cents && !s.remit);
  });
const existing = { id, version: z.int().positive() };
const assign = { assignee: id.nullable(), due: day };
const command = z
  .object({
    practiceId: id,
    offset: z.int().min(0).max(1000000).default(0),
    change: z
      .discriminatedUnion('type', [
        z.object({ type: z.literal('open'), ...assign, service: line, confirmed: z.literal(true) }).strict(),
        z.object({ type: z.literal('assign'), ...existing, ...assign }).strict(),
        z
          .object({ type: z.literal('review'), ...existing, service: line, confirmed: z.literal(true) })
          .strict(),
        z.object({ type: z.literal('close'), ...existing }).strict(),
      ])
      .optional(),
  })
  .strict();
const stale = () => new WorkflowError(409, 'The audit case or line changed. Refresh and review it again.');

export async function auditRecovery(actor: Actor, raw: unknown) {
  const { practiceId, change, offset } = parse(command, raw);
  return practiceTransaction(actor, async (tx) => {
    const access = await practiceBilling(tx, actor);
    if (!access || access.clinic.id !== practiceId)
      throw new WorkflowError(403, 'Ontario billing access required.');
    const scope = [practiceId, actor.userId];
    let record = practiceId;
    if (change && 'assignee' in change) {
      if (
        change.assignee &&
        !(await roster(actor.userId, practiceId, access.contract?.billingStaff ?? [])).some(
          (s) => s.id === change.assignee,
        )
      )
        throw new WorkflowError(403, 'Choose an authorized billing team member.');
      const today = (await tx.query('SELECT public.clinic_today()::text AS day')).rows[0]!.day;
      if (change.due < today || (change.type === 'open' && change.service.date > today))
        throw new WorkflowError(400, 'Check the service and follow-up dates.');
    }
    if (change?.type === 'open') {
      const s = change.service;
      if (!['rejected', 'adjusted'].includes(s.outcome) || s.paid_cents >= s.billed_cents)
        throw new WorkflowError(400, 'Choose a rejection or short payment.');
      const saved = await tx.query(
        `INSERT INTO private.audit_recovery
    (practice_id,physician_id,assignee_id,due_on,visit,member,line,service_day,model,code,units,billed,baseline,original_revision,revision,paid,outcome,remit)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14,$13,$15,$16)
    ON CONFLICT DO NOTHING RETURNING id`,
        [
          ...scope,
          change.assignee,
          change.due,
          s.visit,
          s.member,
          s.line,
          s.date,
          s.model,
          s.code,
          s.units,
          s.billed_cents,
          s.paid_cents,
          s.revision,
          s.outcome,
          s.remit,
        ],
      );
      if (!saved.rowCount) throw stale();
      record = saved.rows[0]!.id;
    } else if (change) {
      record = change.id;
      const target = [...scope, change.id, change.version];
      const where = 'WHERE practice_id=$1 AND physician_id=$2 AND id=$3 AND version=$4';
      if (change.type === 'review') {
        const s = change.service;
        if (['adjusted', 'paid'].includes(s.outcome) && !s.remit)
          throw new WorkflowError(400, 'Remittance reference required.');
        // A later reversal reopens even a previously closed case. Never infer payment from disappearance.
        const updated = await tx.query(
          `UPDATE private.audit_recovery SET outcome=$5,paid=$6,remit=$7,revision=$8,version=version+1,
       closed_at=CASE WHEN $6>=billed THEN now() ELSE NULL END,acknowledged_at=NULL
       ` +
            where +
            ` AND revision<$8 AND visit=$9 AND member=$10 AND line=$11 AND service_day=$12 AND model=$13 AND code=$14 AND units=$15 AND billed=$16`,
          [
            ...target,
            s.outcome,
            s.paid_cents,
            s.remit,
            s.revision,
            s.visit,
            s.member,
            s.line,
            s.date,
            s.model,
            s.code,
            s.units,
            s.billed_cents,
          ],
        );
        if (!updated.rowCount) throw stale();
      } else {
        const updated =
          change.type === 'assign'
            ? await tx.query(
                'UPDATE private.audit_recovery SET assignee_id=$5,due_on=$6,acknowledged_at=NULL,closed_at=NULL,version=version+1 ' +
                  where +
                  ' AND paid<billed',
                [...target, change.assignee, change.due],
              )
            : await tx.query(
                'UPDATE private.audit_recovery SET closed_at=now(),version=version+1 ' +
                  where +
                  ' AND closed_at IS NULL',
                target,
              );
        if (!updated.rowCount) throw stale();
      }
    }
    const event = change
      ? {
          type: change.type,
          version: change.type === 'open' ? 1 : change.version + 1,
          ...('service' in change
            ? {
                revision: change.service.revision,
                paid: change.service.paid_cents,
                outcome: change.service.outcome,
              }
            : {}),
          ...('assignee' in change ? { assignee: change.assignee, due: change.due } : {}),
        }
      : { offset };
    await tx.query(
      `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,new_values)
    VALUES($1,$1,$2,'audit_recovery',$3,$4::jsonb)`,
      [actor.userId, change ? 'update' : 'view', record, JSON.stringify(event)],
    );
    const items = (
      await tx.query(
        `SELECT id,visit,member,line,service_day::text AS date,model,code,units,billed AS billed_cents,
    baseline,revision,paid AS paid_cents,outcome,remit,assignee_id AS assignee,due_on::text AS due,acknowledged_at AS seen,
    closed_at AS closed,version FROM private.audit_recovery WHERE practice_id=$1 AND physician_id=$2
    ORDER BY closed_at NULLS FIRST,due_on,id LIMIT 51 OFFSET $3`,
        [...scope, offset],
      )
    ).rows;
    const totals = (
      await tx.query(
        `SELECT count(*) FILTER(WHERE closed_at IS NULL)::int AS open,
    count(*) FILTER(WHERE closed_at IS NULL AND due_on<public.clinic_today())::int AS overdue,
    coalesce(sum(greatest(least(paid,billed)-baseline,0)),0)::float8 AS recovered
    FROM private.audit_recovery WHERE practice_id=$1 AND physician_id=$2`,
        scope,
      )
    ).rows[0];
    return { items: items.slice(0, 50), more: items.length > 50, totals, offset };
  });
}
