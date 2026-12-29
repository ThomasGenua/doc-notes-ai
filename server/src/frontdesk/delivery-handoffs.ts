import { z } from 'zod';
import { config } from '../config.js';
import type { Executor } from '../db.js';
import { digest, WorkflowError } from '../clinical/connected/shared.js';
import { confirmFrontDesk, frontDeskTransaction, FrontDeskRefusal } from './access.js';

export const grace = config.BILLING_PAST_DUE_GRACE_DAYS;
const id = z.string().uuid();
const token = z.string().length(64);
export const assignment = z.object({ practiceId: id, primary: token, backup: token.optional() }).strict();

export async function lockDelivery(tx: Executor, owner: string, attempt: string) {
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['delivery-review:' + owner + ':' + attempt]);
}

// Bind the displayed practice and name to the exact grants, including a
// membership or clinician permission removed and later created again.
async function directory(tx: Executor) {
  const { rows } = await tx.query<{
    practiceId: string;
    practice: string;
    id: string;
    name: string;
    joined: string;
    allowed: string;
  }>(
    `SELECT practice_id AS "practiceId",practice_name AS practice,id,name,
      joined_at::text AS joined,allowed_at::text AS allowed
    FROM private.delivery_staff($1) ORDER BY practice_name,practice_id,name,id`,
    [grace],
  );
  return rows.map((row) => ({ ...row, token: digest(row) }));
}

export async function deliveryDirectory(tx: Executor) {
  return (await directory(tx)).map(({ practiceId, practice, name, token }) => ({
    practiceId,
    practice,
    name,
    token,
  }));
}

// Called only in a clinician-initiated transaction, after the planned retry
// has passed the same snapshot and review checks as an unassigned retry.
export async function saveHandoff(
  tx: Executor,
  owner: string,
  attempt: string,
  revision: number,
  sourcePractice: string | null,
  choice: z.infer<typeof assignment>,
) {
  const changed = () => new WorkflowError(409, 'Refresh the delivery and check front desk access.');
  const { practiceId } = choice;
  if (sourcePractice && sourcePractice !== practiceId) throw changed();
  const members = (await directory(tx)).filter((m) => m.practiceId === practiceId);
  const primary = members.find((m) => m.token === choice.primary);
  const backup = members.find((m) => m.token === choice.backup);
  if (!primary || (choice.backup && (!backup || backup.id === primary.id))) throw changed();
  const ids = [primary.id, ...(backup ? [backup.id] : [])].sort();
  for (const staff of ids) {
    try {
      await confirmFrontDesk(tx, staff, practiceId, owner);
    } catch (e) {
      if (e instanceof FrontDeskRefusal) throw changed();
      throw e;
    }
  }
  const locked = await directory(tx);
  if (![choice.primary, choice.backup].every((t) => !t || locked.some((m) => m.token === t))) throw changed();
  await tx.query(
    `INSERT INTO private.delivery_handoffs(
    physician_id,attempt_id,revision,practice_id,practice_name,allowed_at,
    primary_id,primary_name,primary_joined,backup_id,backup_name,backup_joined)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      owner,
      attempt,
      revision,
      practiceId,
      primary.practice,
      primary.allowed,
      primary.id,
      primary.name,
      primary.joined,
      backup?.id ?? null,
      backup?.name ?? null,
      backup?.joined ?? null,
    ],
  );
}

const scope = z.object({ practiceId: id, clinicianId: id }).strict();
const list = scope.extend({ offset: z.int().min(0).max(1000000).default(0) });
const report = scope.extend({
  id,
  snapshot: token,
  confirmed: z.literal(true),
  outcome: z.enum(['reached', 'no_answer', 'needs_clinician']),
});
type DeskRow = {
  id: string;
  patient: string;
  name: string;
  dob: string | null;
  phone: string | null;
  due: string;
  overdue: boolean;
  backup: boolean;
  revision: number;
  channel: string;
  at: string;
};
// No chart, message content, original destination, provider identifiers or
// clinician review history. A phone preference is not proof of consent.
const queue = `SELECT a.attempt_id AS id,a.revision,a.patient_id AS patient,a.channel,a.attempted_at AS at,
    concat_ws(' ',p.first_name,p.last_name) AS name,p.date_of_birth::text AS dob,
    CASE WHEN lower(p.preferred_contact_method) IN ('phone','telephone') THEN p.phone END AS phone,
    a.due_on::text AS due,a.due_on<public.clinic_today() AS overdue,a.handoff->>'active'='backup' AS backup
  FROM private.delivery_work_for($1,$2) a JOIN public.patients p ON p.id=a.patient_id AND p.physician_id=$1
  WHERE a.practice_id=$3 AND a.recipient=$4 AND a.decision='retry' AND a.due_on IS NOT NULL`;

function present(row: DeskRow, args: (string | number)[]) {
  const { patient, revision, ...visible } = row;
  return { ...visible, snapshot: digest([args, visible, patient, revision]) };
}

export async function deliveryQueue(actor: string, raw: unknown) {
  const { clinicianId, practiceId, offset } = list.parse(raw);
  return frontDeskTransaction(actor, async (tx) => {
    await confirmFrontDesk(tx, actor, practiceId, clinicianId);
    const args = [clinicianId, grace, practiceId, actor];
    const { rows } = await tx.query<DeskRow>(queue + ' ORDER BY a.due_on,a.attempt_id LIMIT 26 OFFSET $5', [
      ...args,
      offset,
    ]);
    const shown = rows.slice(0, 25);
    if (shown.length)
      await tx.query(
        `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id)
      SELECT $1,$2,'view','delivery_handoffs',attempt,patient FROM unnest($3::uuid[],$4::uuid[]) AS page(attempt,patient)`,
        [clinicianId, actor, shown.map((r) => r.id), shown.map((r) => r.patient)],
      );
    return { offset, more: rows.length > 25, items: shown.map((row) => present(row, args)) };
  });
}

export async function reportDelivery(actor: string, raw: unknown) {
  const b = report.parse(raw);
  const changed = () =>
    new FrontDeskRefusal(409, 'delivery_changed', 'Refresh the assignment before retrying.');
  return frontDeskTransaction(actor, async (tx) => {
    await lockDelivery(tx, b.clinicianId, b.id);
    await confirmFrontDesk(tx, actor, b.practiceId, b.clinicianId);
    const args = [b.clinicianId, grace, b.practiceId, actor];
    const row = (await tx.query<DeskRow>(queue + ' AND a.attempt_id=$5 FOR SHARE OF p', [...args, b.id]))
      .rows[0];
    if (!row || present(row, args).snapshot !== b.snapshot) throw changed();
    const saved = await tx.query(
      `UPDATE private.delivery_handoffs h
      SET outcome=$6,reported_by=$4,reported_at=clock_timestamp()
      FROM private.delivery_work_for($1,$2) a
      WHERE h.physician_id=$1 AND h.practice_id=$3 AND h.attempt_id=$5 AND h.outcome IS NULL
        AND a.attempt_id=h.attempt_id AND a.practice_id=h.practice_id AND a.recipient=$4
        AND a.revision=h.revision AND h.revision=$7 AND a.patient_id=$8`,
      [...args, b.id, b.outcome, row.revision, row.patient],
    );
    if (saved.rowCount !== 1) throw changed();
    await tx.query(
      `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
      VALUES($1,$2,'update','delivery_handoffs',$3,$4,$5::jsonb)`,
      [
        b.clinicianId,
        actor,
        b.id,
        row.patient,
        JSON.stringify({ revision: row.revision, outcome: b.outcome }),
      ],
    );
    return { saved: true };
  });
}
