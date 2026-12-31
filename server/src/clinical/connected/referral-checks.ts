import { z } from 'zod';
import type { Actor } from '../../db.js';
import { chart, digest, id, parse, WorkflowError, type Tx } from './shared.js';

// Both the tracker and the safety inbox use the same live evidence. A manual
// "completed" status is not clinical acknowledgement. A later call can bring
// a check forward, but can never postpone the original safety deadline.
export const referralWork = `referral_base AS (
 SELECT r.id,r.patient_id,concat_ws(' ',p.first_name,p.last_name) AS name,r.specialist_name AS specialist,
 r.specialty,r.urgency,r.updated_at::text AS source,r.scheduled_date AS booked,r.chart_letter_id AS letter,r.report_document_id AS document,
 (r.created_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date AS created,
 (least(r.sent_at,r.provider_confirmed_at,r.recipient_confirmed_at) AT TIME ZONE current_setting('app.clinic_time_zone'))::date AS sent,
 (r.recipient_confirmed_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date AS receipt,
 (r.report_received_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date AS received,
 CASE r.urgency WHEN 'stat' THEN 2 WHEN 'urgent' THEN 7 ELSE 30 END AS days,
 e.due_date AS exception,e.version AS issue,
 coalesce(h.revision,0) AS revision,
 CASE WHEN h.source_at=r.updated_at THEN h.next_on END AS next
 FROM public.referrals r
 JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id AND p.archived_at IS NULL
 LEFT JOIN public.referral_exceptions e ON e.id=r.id AND e.patient_id=r.patient_id AND e.physician_id=r.physician_id AND e.state='open'
 LEFT JOIN LATERAL (
   SELECT revision,source_at,next_on FROM private.referral_checks h
   WHERE h.physician_id=r.physician_id AND h.patient_id=r.patient_id AND h.referral_id=r.id
   ORDER BY revision DESC LIMIT 1
 ) h ON true
 WHERE r.physician_id=$1 AND r.status IS DISTINCT FROM 'cancelled' AND r.acknowledged_at IS NULL
 AND NOT EXISTS(SELECT FROM public.consent_directives c WHERE c.patient_id=p.id AND c.physician_id=$1
   AND c.effective_on<=public.clinic_today() AND (c.withdrawn_on IS NULL OR c.withdrawn_on>public.clinic_today()))
), referral_stage AS (
 SELECT b.*,
  CASE WHEN received IS NOT NULL THEN 'review'
       WHEN exception IS NOT NULL THEN 'exception'
       WHEN booked<public.clinic_today() THEN 'report'
       WHEN booked IS NOT NULL THEN 'booked'
       WHEN receipt IS NOT NULL THEN 'booking'
       WHEN sent IS NOT NULL THEN 'receipt' ELSE 'send' END AS stage,
  least(exception,CASE WHEN received IS NOT NULL THEN received+3
    ELSE least(booked, coalesce(sent+days,created+least(days,14))) END) AS deadline
 FROM referral_base b
), referral_work AS (
 SELECT s.*,least(deadline,next) AS due FROM referral_stage s
)`;

// Metadata only. A recent approved file on the same chart still needs a
// clinician to identify it. Never infer a report from its file name.
export const reportCandidates = `
  FROM public.patient_documents d
  JOIN public.document_text_reviews t ON t.document_id=d.id AND t.patient_id=d.patient_id
    AND t.physician_id=d.physician_id AND t.source_path=d.file_path AND t.state='approved'
  WHERE d.physician_id=$1 AND d.patient_id=r.patient_id AND d.withdrawn_at IS NULL
    AND (d.uploaded_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date>=r.created
    AND d.uploaded_at<=now()
    AND NOT EXISTS(SELECT FROM public.referrals used WHERE used.physician_id=$1 AND used.report_document_id=d.id)
    AND NOT EXISTS(SELECT FROM public.document_filing_corrections c WHERE c.document_id=d.id)`;

const list = z
  .object({
    filter: z.enum(['all', 'due', 'urgent', 'review', 'exception', 'documents']).default('all'),
    offset: z.int().min(0).max(1000000).default(0),
  })
  .strict();
const record = z
  .object({
    patientId: id,
    referralId: id,
    snapshot: z.string().length(64),
    outcome: z.enum(['no_answer', 'waiting', 'information_requested', 'escalated']),
    next: z.iso.date(),
    confirmed: z.literal(true),
  })
  .strict();

type Row = {
  id: string;
  patient_id: string;
  revision: number;
  source: string;
  stage: string;
  created: string;
  received: string | null;
  document: string | null;
  exception: string | null;
  name: string;
  specialist: string;
};
const stamp = (actor: Actor, row: Row) => digest([actor.userId, row]);

export async function referralQueue(tx: Tx, actor: Actor, raw: unknown) {
  const { filter, offset } = parse(list, raw);
  const page = (
    await tx.query<{
      today: string;
      latest: string;
      total: number;
      overdue: number;
      items: { row: Row; history: unknown[] }[];
    }>(
      `WITH ${referralWork}, filtered AS MATERIALIZED (
 SELECT * FROM referral_work r WHERE CASE $2
    WHEN 'due' THEN due<=public.clinic_today()
    WHEN 'urgent' THEN urgency IN ('urgent','stat')
    WHEN 'documents' THEN document IS NULL AND EXISTS (SELECT 1 ${reportCandidates})
    WHEN 'review' THEN stage='review'
    WHEN 'exception' THEN exception IS NOT NULL
    ELSE true END
 ), page AS (
 SELECT *,row_number() OVER(ORDER BY due,CASE urgency WHEN 'stat' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END,id) AS pos
 FROM filtered ORDER BY pos LIMIT 25 OFFSET $3
 )
 SELECT public.clinic_today()::text AS today,(public.clinic_today()+30)::text AS latest,
 (SELECT count(*)::int FROM filtered) AS total,
 (SELECT count(*)::int FROM referral_work WHERE due<public.clinic_today()) AS overdue,
 coalesce((SELECT jsonb_agg(jsonb_build_object('row',to_jsonb(p)-'pos','history',coalesce((
   SELECT jsonb_agg(x ORDER BY x.revision DESC) FROM (
     SELECT h.revision,h.outcome,h.next_on AS next,h.checked_at AS at FROM private.referral_checks h
     WHERE h.physician_id=$1 AND h.referral_id=p.id AND h.patient_id=p.patient_id
     ORDER BY h.revision DESC LIMIT 5
   ) x
 ),'[]'::jsonb)) ORDER BY p.pos) FROM page p),'[]'::jsonb) AS items`,
      [actor.userId, filter, offset],
    )
  ).rows[0]!;
  if (page.items.length)
    await tx.query(
      `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id)
    SELECT $1,$1,'view','referral_checks',r,p FROM unnest($2::uuid[],$3::uuid[]) records(r,p)`,
      [actor.userId, page.items.map((i) => i.row.id), page.items.map((i) => i.row.patient_id)],
    );
  return {
    ...page,
    offset,
    items: page.items.map(({ row, history }) => {
      const { source: _source, patient_id: patientId, ...shown } = row;
      return { ...shown, patientId, history, snapshot: stamp(actor, row) };
    }),
  };
}

export async function currentReferral(
  tx: Tx,
  actor: Actor,
  b: { patientId: string; referralId: string; snapshot: string },
  lock: boolean,
) {
  await chart(tx, actor, b.patientId);
  const args = [actor.userId, b.patientId, b.referralId];
  if (lock)
    await tx.query(
      'SELECT id FROM public.referrals WHERE physician_id=$1 AND patient_id=$2 AND id=$3 FOR UPDATE',
      args,
    );
  const current = (
    await tx.query<{ row: Row }>(
      `WITH ${referralWork}
    SELECT to_jsonb(r) AS row FROM referral_work r WHERE r.patient_id=$2 AND r.id=$3`,
      args,
    )
  ).rows[0]?.row;
  if (!current || stamp(actor, current) !== b.snapshot)
    throw new WorkflowError(409, 'Refresh the referral and review the current follow-up date.');
  return current;
}

export async function recordReferralCheck(tx: Tx, actor: Actor, raw: unknown) {
  const b = parse(record, raw);
  const conflict = () =>
    new WorkflowError(409, 'Refresh the referral and review the current follow-up date.');
  const args = [actor.userId, b.patientId, b.referralId];
  const current = await currentReferral(tx, actor, b, true);
  if (current.stage === 'review') throw conflict();
  const saved = await tx.query(
    `INSERT INTO private.referral_checks(physician_id,patient_id,referral_id,revision,source_at,outcome,next_on)
 SELECT $1,$2,$3,$4,$5,$6,$7::date WHERE $7::date BETWEEN public.clinic_today() AND public.clinic_today()+30
 ON CONFLICT DO NOTHING`,
    [...args, current.revision + 1, current.source, b.outcome, b.next],
  );
  if (!saved.rowCount) throw conflict();
  await tx.query(
    `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,patient_id,record_id,new_values)
 VALUES($1,$1,'update','referral_checks',$2,$3,$4::jsonb)`,
    [...args, JSON.stringify({ revision: current.revision + 1, outcome: b.outcome })],
  );
  return { saved: true };
}
