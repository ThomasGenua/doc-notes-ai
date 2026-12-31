import { z } from 'zod';
import type { Actor } from '../../db.js';
import { currentReferral, reportCandidates } from './referral-checks.js';
import { readResult } from './results.js';
import { digest, id, parse, patientIdentity, type Tx, WorkflowError } from './shared.js';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const target = z.object({ patientId: id, referralId: id, snapshot: hash }).strict();
const list = target.extend({ offset: z.int().min(0).max(1000000).default(0) });
const preview = target.extend({ documentId: id });
const decision = preview.extend({ proof: hash, confirmed: z.literal(true) });
const receive = decision.extend({ receivedOn: z.iso.date() });
const stale = () => new WorkflowError(409, 'Refresh the referral and review the current document.');

async function audit(tx: Tx, actor: Actor, b: z.infer<typeof target>, action: string, write = false) {
  await tx.query(
    `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,patient_id,record_id,new_values)
    VALUES($1,$1,$2,'referrals',$3,$4,$5::jsonb)`,
    [
      actor.userId,
      write ? 'update' : 'view',
      b.patientId,
      b.referralId,
      JSON.stringify({ workflow: action }),
    ],
  );
}

export async function referralReport(tx: Tx, actor: Actor, action: string, raw: unknown) {
  if (action === 'referral-documents') {
    const b = parse(list, raw);
    const current = await currentReferral(tx, actor, b, false);
    if (current.document) throw stale();
    const items = (
      await tx.query<{ id: string; label: string; day: string }>(
        `
      WITH r AS (SELECT $2::uuid AS patient_id,$3::date AS created)
      SELECT d.id,d.file_name AS label,
        (d.uploaded_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date::text AS day
      FROM r CROSS JOIN LATERAL (SELECT d.id,d.file_name,d.uploaded_at ${reportCandidates}) d
      ORDER BY d.uploaded_at DESC,d.id DESC LIMIT 21 OFFSET $4`,
        [actor.userId, b.patientId, current.created, b.offset],
      )
    ).rows;
    await audit(tx, actor, b, action);
    return { items: items.slice(0, 20), more: items.length > 20, offset: b.offset };
  }

  const receipt = action === 'referral-receive' ? parse(receive, raw) : null;
  const change = action === 'referral-acknowledge' ? parse(decision, raw) : receipt;
  const b = change ?? parse(preview, raw);
  const args = [actor.userId, b.patientId, b.documentId];
  // Serialize competing matches across different referrals, then recheck the
  // document in a fresh statement. The referral's lock guards against retries.
  if (change)
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['referral-document:' + b.documentId]);
  const current = await currentReferral(tx, actor, b, !!change);
  const linked = current.document !== null;
  if (linked && (current.stage !== 'review' || current.document !== b.documentId)) throw stale();
  const patient = await patientIdentity(tx, actor, b.patientId);
  const doc = (
    await tx.query<{ day: string; today: string; etag: string }>(
      `
    SELECT (d.uploaded_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date::text AS day,
      public.clinic_today()::text AS today,t.source_etag AS etag
    FROM public.patient_documents d
    JOIN public.document_text_reviews t ON t.document_id=d.id AND t.patient_id=d.patient_id AND t.physician_id=d.physician_id
    WHERE d.physician_id=$1 AND d.patient_id=$2 AND d.id=$3 AND d.withdrawn_at IS NULL
      AND t.source_path=d.file_path AND t.state='approved'
      AND NOT EXISTS(SELECT FROM public.document_filing_corrections c WHERE c.document_id=d.id)
      AND ($4::boolean OR (d.uploaded_at<=now() AND
        (d.uploaded_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date>=$5::date AND
        NOT EXISTS(SELECT FROM public.referrals r WHERE r.physician_id=$1 AND r.report_document_id=d.id)))
    FOR SHARE OF d,t`,
      [...args, linked, current.created],
    )
  ).rows[0];
  if (!doc) throw stale();
  // This verifies object identity and reads clinician-approved text only.
  const source = await readResult(tx, actor, b.patientId, 'document', b.documentId);
  const tracked = (
    await tx.query<{ id: string; version: number; state: string; source_hash: string }>(
      `
    SELECT id,version,state,source_hash FROM public.result_followthrough
    WHERE physician_id=$1 AND patient_id=$2 AND source_kind='document' AND source_id=$3 FOR SHARE`,
      args,
    )
  ).rows[0];
  const reviewed = !!tracked && tracked.source_hash === source.hash && tracked.state !== 'received';
  const canAcknowledge = linked && reviewed && !current.exception;
  const proof = digest([actor.userId, b.snapshot, patient, b.documentId, doc, source.hash, tracked]);
  if (!change) {
    await audit(tx, actor, b, action);
    return {
      proof,
      patient,
      title: source.title,
      content: source.content,
      uploaded: doc.day,
      linked,
      canAcknowledge,
    };
  }
  if (change.proof !== proof) throw stale();
  if (receipt) {
    if (
      linked ||
      receipt.receivedOn < current.created ||
      receipt.receivedOn > doc.today ||
      (current.received && receipt.receivedOn !== current.received)
    )
      throw stale();
    // Some offices record a fax before the scan reaches the chart. Preserve
    // that exact timestamp. The usual trigger logs only a first receipt.
    const updated = await tx.query(
      `UPDATE public.referrals
      SET report_received_at=coalesce(report_received_at,($5::date + time '12:00') AT TIME ZONE current_setting('app.clinic_time_zone')),
          report_document_id=$3,updated_at=clock_timestamp()
      WHERE physician_id=$1 AND patient_id=$2 AND id=$4
        AND report_document_id IS NULL AND acknowledged_at IS NULL AND status IS DISTINCT FROM 'cancelled'`,
      [...args, b.referralId, receipt.receivedOn],
    );
    if (!updated.rowCount) throw stale();
  } else {
    if (!canAcknowledge) throw stale();
    await tx.query('SELECT public.acknowledge_referral_report($1,$2)', [b.referralId, proof]);
  }
  await audit(tx, actor, b, action, true);
  return { saved: true };
}
