import { z } from 'zod';
import type { Actor, Executor } from '../db.js';
import { parse } from '../clinical/connected/shared.js';
import { practiceTransaction } from '../clinical/connected/practice-work.js';
import { practiceBilling, deadline, rulesFor } from './visit-review.js';

export function classifyBilling(row: {
  stage: string | null;
  local: string | null;
  claims: number;
  noteId: string | null;
  signed: boolean;
  amount: number;
  paid: number;
  age: number;
}) {
  if (!row.noteId || !row.signed) return 'documentation';
  if (row.claims > 1 || (row.claims > 0 && row.stage)) return 'conflict';
  const stage = row.stage ?? row.local;
  if (!stage) return 'missing';
  if (stage === 'rejected') return 'rejected';
  if (stage === 'adjusted' || (row.stage === 'paid' && row.amount !== row.paid)) return 'difference';
  if (['paid', 'excluded'].includes(stage)) return 'closed';
  if (row.age >= 7) return 'stalled';
  return 'pending';
}

async function visits(tx: Executor, actor: Actor, from: string, through: string) {
  // Pull by service date, including completed appointments for which a chart note was never started.
  const access = await practiceBilling(tx, actor);
  if (!access) return null;
  const { clinic, contract } = access;
  const rows = (
    await tx.query(
      `WITH visits AS (
 SELECT n.id AS note_id,n.patient_id,n.signed_at,coalesce(a.scheduled_at,n.created_at) AS service,n.appointment_id
 FROM public.patient_notes n LEFT JOIN public.appointments a ON a.id=n.appointment_id AND a.patient_id=n.patient_id AND a.physician_id=n.physician_id
 WHERE n.physician_id=$1
 UNION ALL
 SELECT NULL,a.patient_id,NULL,a.scheduled_at,a.id FROM public.appointments a WHERE a.physician_id=$1 AND a.status='completed'
 AND NOT EXISTS(SELECT 1 FROM public.patient_notes n WHERE n.physician_id=$1 AND n.patient_id=a.patient_id AND (n.appointment_id=a.id OR n.id=a.documenting_note_id)))
 SELECT v.note_id AS "noteId",v.patient_id AS "patientId",v.appointment_id AS "appointmentId",
 concat_ws(' ',p.first_name,p.last_name) AS patient,(v.service AT TIME ZONE 'America/Toronto')::date AS day,v.signed_at IS NOT NULL AS signed,
 x.id AS "accountId",x.stage,x.revision,x.reason,x.reference,x.packet->>'model' AS model,x.packet->>'kind' AS kind,
 coalesce((x.packet->>'amount')::int,0) AS amount,coalesce(x.paid_cents,0) AS paid,
 l.status AS local,coalesce(l.count,0) AS claims,l.disposition,
 (public.clinic_today()-(coalesce(x.updated_at,l.updated_at,v.signed_at,v.service) AT TIME ZONE 'America/Toronto')::date) AS age,
 (SELECT coalesce(sum(active_ms),0)::int FROM public.note_review_sessions r WHERE r.physician_id=$1 AND r.note_id=v.note_id) AS "reviewMs",
 EXISTS(SELECT 1 FROM public.note_addenda d WHERE d.physician_id=$1 AND d.note_id=v.note_id AND d.created_at>x.created_at) AS amended
 FROM visits v JOIN public.patients p ON p.id=v.patient_id AND p.physician_id=$1 AND p.archived_at IS NULL
 LEFT JOIN LATERAL (SELECT * FROM private.visit_accounts a WHERE a.physician_id=$1 AND a.practice_id=$4 AND a.note_id=v.note_id ORDER BY created_at DESC,id LIMIT 1) x ON true
 LEFT JOIN LATERAL (SELECT c.status,c.updated_at,c.disposition,count(*) OVER()::int FROM public.ohip_claims c WHERE c.physician_id=$1 AND c.note_id=v.note_id ORDER BY c.created_at DESC LIMIT 1) l ON true
 WHERE (v.service AT TIME ZONE 'America/Toronto')::date BETWEEN $2::date AND $3::date ORDER BY v.service,v.note_id LIMIT 501`,
      [actor.userId, from, through, clinic.id],
    )
  ).rows;
  const scheduled = (
    await tx.query(
      `SELECT a.id AS "appointmentId",a.patient_id AS "patientId",concat_ws(' ',p.first_name,p.last_name) AS patient,
 (a.scheduled_at AT TIME ZONE 'America/Toronto')::date AS day,x.stage,x.id AS "accountId",x.reference,x.reason,
 (x.packet->'patient'->>'dob' IS DISTINCT FROM p.date_of_birth::text OR p.health_card_province IS DISTINCT FROM 'ON'
 OR concat(x.packet->'patient'->>'healthNumber',x.packet->'patient'->>'versionCode') IS DISTINCT FROM upper(regexp_replace(p.health_card_number,'[ -]','','g'))
 OR x.packet->>'day' IS DISTINCT FROM (a.scheduled_at AT TIME ZONE 'America/Toronto')::date::text) AS changed
 FROM public.appointments a JOIN public.patients p ON p.physician_id=a.physician_id AND p.id=a.patient_id AND p.archived_at IS NULL
 LEFT JOIN LATERAL(SELECT * FROM private.visit_accounts x WHERE x.appointment_id=a.id AND x.kind='eligibility' AND x.practice_id=$2 AND x.physician_id=$1 ORDER BY created_at DESC LIMIT 1)x ON true
 WHERE a.physician_id=$1 AND a.status IN ('scheduled','confirmed','checked-in','in-room','with-provider')
 AND (a.scheduled_at AT TIME ZONE 'America/Toronto')::date BETWEEN $3::date AND $4::date ORDER BY a.scheduled_at LIMIT 501`,
      [actor.userId, clinic.id, from, through],
    )
  ).rows;
  const items = rows.slice(0, 500).map((r) => {
    const rules = rulesFor(r.day, contract);
    const flag =
      r.amended && r.kind === 'claim'
        ? 'amended'
        : classifyBilling(r as Parameters<typeof classifyBilling>[0]);
    const due =
      rules &&
      !['submitted', 'paid', 'adjusted', 'rejected', 'excluded', 'invoiced'].includes(r.stage ?? r.local)
        ? deadline(r.day, rules.initial)
        : null;
    return { ...r, flag, due, ruleSource: rules?.source };
  });
  return {
    practice: clinic.name,
    partner: contract?.name,
    direct: !!contract?.endpoint && !!contract.tokenEnv && !!process.env[contract.tokenEnv],
    items,
    scheduled: scheduled
      .slice(0, 500)
      .map((a) => (a.changed ? { ...a, stage: null, accountId: null, reference: null, reason: null } : a)),
    more: rows.length > 500 || scheduled.length > 500,
  };
}
export function billingBoard(actor: Actor, raw: unknown) {
  const range = parse(
    z
      .object({ from: z.iso.date(), through: z.iso.date() })
      .strict()
      .refine((b) => b.from <= b.through && Date.parse(b.through) - Date.parse(b.from) <= 366 * 86400000),
    raw,
  );
  return practiceTransaction(
    actor,
    async (tx) => {
      const billing = await visits(tx, actor, range.from, range.through);
      if (billing)
        await tx.query(
          `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,new_values) VALUES($1,$1,'view','visit_accounts',$2::jsonb)`,
          [actor.userId, JSON.stringify(range)],
        );
      return { billing };
    },
    { repeatableRead: true },
  );
}
