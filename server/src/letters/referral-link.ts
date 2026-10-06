import { withActor, type Actor } from '../db.js';
import { InstructionError, uuid } from '../instructions/shared.js';

const URGENCY: Record<string, string> = { routine: 'routine', soon: 'urgent', urgent: 'stat' };

export async function startReferral(actor: Actor, body: Record<string, unknown>) {
  if (!uuid(body.patientId) || !uuid(body.letterId) || !uuid(body.idempotencyKey)) throw new InstructionError(400, 'Invalid referral');
  return withActor(actor, async tx => {
    const existing = (await tx.query('SELECT * FROM public.referrals WHERE physician_id=$1 AND idempotency_key=$2',
      [actor.userId, body.idempotencyKey])).rows[0];
    if (existing) {
      if (existing.chart_letter_id !== body.letterId || existing.patient_id !== body.patientId) {
        throw new InstructionError(409, 'That referral key was already used');
      }
      return existing;
    }
    const letter = (await tx.query(
      'SELECT * FROM public.chart_letters WHERE id=$1 AND patient_id=$2 AND physician_id=$3',
      [body.letterId, body.patientId, actor.userId])).rows[0];
    if (!letter) throw new InstructionError(404, 'Saved letter not found');
    if (letter.kind !== 'referral_letter') throw new InstructionError(400, 'Only a referral letter can start a referral');
    const fields = (letter.fields ?? {}) as Record<string, unknown>;
    const specialty = typeof fields.specialty === 'string' && fields.specialty.trim() ? fields.specialty.trim() : letter.recipient || 'Specialty';
    const reason = typeof fields.reason === 'string' && fields.reason.trim() ? fields.reason.trim().slice(0, 2000) : letter.title;
    const urgency = URGENCY[String(fields.urgency ?? 'routine')] ?? 'routine';
    const specialist = typeof letter.contact_snapshot?.name === 'string' && letter.contact_snapshot.name
      ? letter.contact_snapshot.name : letter.recipient || specialty;
    const profile = (await tx.query<{ full_name: string | null }>('SELECT full_name FROM public.profiles WHERE user_id=$1', [actor.userId])).rows[0];
    const row = (await tx.query(`INSERT INTO public.referrals
        (physician_id, patient_id, patient_name, referring_provider, specialist_name, specialty, reason, urgency, status,
         chart_letter_id, contact_id, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10,$11) RETURNING *`,
    [actor.userId, letter.patient_id, letter.patient_name, profile?.full_name ?? '', specialist.slice(0, 300), specialty.slice(0, 120),
      reason, urgency, letter.id, letter.contact_id, body.idempotencyKey])).rows[0];
    await tx.query(`INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail, idempotency_key)
      VALUES ($1,$2,$3,'document_saved',false,$4::jsonb,$5)`,
    [row.id, actor.userId, letter.patient_id, JSON.stringify({ letter_id: letter.id }), body.idempotencyKey]);
    return row;
  });
}

export async function recordReferralReport(actor: Actor, body: Record<string, unknown>) {
  if (!uuid(body.referralId) || !uuid(body.patientId) || !uuid(body.idempotencyKey)) throw new InstructionError(400, 'Invalid referral');
  if (typeof body.receivedOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.receivedOn)) throw new InstructionError(400, 'A received date is required');
  const summary = typeof body.summary === 'string' ? body.summary.trim().slice(0, 2000) : '';
  const documentId = body.documentId == null || body.documentId === '' ? null : body.documentId;
  if (documentId != null && !uuid(documentId)) throw new InstructionError(400, 'That document is not on this chart');
  return withActor(actor, async tx => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`referral-report:${body.referralId}`]);
    const replay = (await tx.query(
      `SELECT referral_id FROM public.referral_events WHERE referral_id=$1 AND idempotency_key=$2`,
      [body.referralId, body.idempotencyKey])).rows[0];
    const referral = (await tx.query(
      `SELECT * FROM public.referrals WHERE id=$1 AND physician_id=$2 AND patient_id=$3 FOR UPDATE`,
      [body.referralId, actor.userId, body.patientId])).rows[0];
    if (!referral) throw new InstructionError(404, 'Referral not found');
    if (replay) return { referral, already: true };
    if (referral.report_received_at) throw new InstructionError(409, 'A report is already recorded for this referral');
    await tx.query(`SELECT set_config('app.skip_referral_event', 'on', true)`);
    let updated;
    try {
      updated = (await tx.query(
        `UPDATE public.referrals SET report_received_at=($4::date + time '12:00'), report_summary=$5, report_document_id=$6
          WHERE id=$1 AND physician_id=$2 AND patient_id=$3 RETURNING *`,
        [body.referralId, actor.userId, body.patientId, body.receivedOn, summary || null, documentId])).rows[0];
    } catch (error) {
      const code = typeof error === 'object' && error && 'code' in error ? String((error as { code: string }).code) : '';
      if (code === '42501') throw new InstructionError(400, 'That document is not on this chart');
      throw error;
    }
    await tx.query(
      `INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail, idempotency_key)
       VALUES ($1,$2,$3,'report_received',true,'{}'::jsonb,$4)`,
      [body.referralId, actor.userId, body.patientId, body.idempotencyKey]);
    return { referral: updated, already: false };
  });
}

export async function confirmRecipient(actor: Actor, body: Record<string, unknown>) {
  if (!uuid(body.referralId) || !uuid(body.patientId) || !uuid(body.idempotencyKey)) throw new InstructionError(400, 'Invalid referral');
  return withActor(actor, async tx => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`referral-receipt:${body.referralId}`]);
    const replay = (await tx.query(
      `SELECT referral_id FROM public.referral_events WHERE referral_id=$1 AND idempotency_key=$2`,
      [body.referralId, body.idempotencyKey])).rows[0];
    const referral = (await tx.query(
      `SELECT * FROM public.referrals WHERE id=$1 AND physician_id=$2 AND patient_id=$3 FOR UPDATE`,
      [body.referralId, actor.userId, body.patientId])).rows[0];
    if (!referral) throw new InstructionError(404, 'Referral not found');
    if (replay || referral.recipient_confirmed_at) return { referral, already: true };
    await tx.query(`SELECT set_config('app.skip_referral_event', 'on', true)`);
    const updated = (await tx.query(
      `UPDATE public.referrals SET recipient_confirmed_at=now()
        WHERE id=$1 AND physician_id=$2 AND patient_id=$3 AND recipient_confirmed_at IS NULL
        RETURNING *`,
      [body.referralId, actor.userId, body.patientId])).rows[0];
    if (!updated) throw new InstructionError(404, 'Referral not found');
    await tx.query(
      `INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail, idempotency_key)
       VALUES ($1,$2,$3,'recipient_confirmed',true,'{}'::jsonb,$4)`,
      [body.referralId, actor.userId, body.patientId, body.idempotencyKey]);
    return { referral: updated, already: false };
  });
}

export async function reviewReferralReport(actor: Actor, body: Record<string, unknown>) {
  if (!uuid(body.referralId) || !uuid(body.patientId) || !uuid(body.idempotencyKey)) throw new InstructionError(400, 'Invalid referral');
  return withActor(actor, async tx => {
    const owned = (await tx.query('SELECT id, report_received_at FROM public.referrals WHERE id=$1 AND physician_id=$2 AND patient_id=$3',
      [body.referralId, actor.userId, body.patientId])).rows[0];
    if (!owned) throw new InstructionError(404, 'Referral not found');
    if (!owned.report_received_at) throw new InstructionError(409, 'Record the returned report before reviewing it');
    try {
      await tx.query('SELECT public.acknowledge_referral_report($1, $2)', [body.referralId, body.idempotencyKey]);
    } catch (error) {
      const code = typeof error === 'object' && error && 'code' in error ? String((error as { code: string }).code) : '';
      if (code === '22023') throw new InstructionError(409, 'Record the returned report before reviewing it');
      throw error;
    }
    const referral = (await tx.query('SELECT * FROM public.referrals WHERE id=$1 AND physician_id=$2', [body.referralId, actor.userId])).rows[0];
    return { referral };
  });
}

export async function referralForLetter(actor: Actor, body: Record<string, unknown>) {
  if (!uuid(body.patientId) || !uuid(body.letterId)) throw new InstructionError(400, 'Invalid referral');
  return withActor(actor, async tx => {
    const referral = (await tx.query(
      `SELECT id,patient_id,patient_name,specialist_name,specialty,reason,urgency,status,created_at,sent_at,scheduled_date,
              report_received_at,report_summary,acknowledged_at,provider_confirmed_at,recipient_confirmed_at,chart_letter_id,contact_id
         FROM public.referrals WHERE physician_id=$1 AND patient_id=$2 AND chart_letter_id=$3
        ORDER BY created_at DESC LIMIT 1`,
      [actor.userId, body.patientId, body.letterId])).rows[0] ?? null;
    const events = referral ? (await tx.query(
      `SELECT id,kind,manual,occurred_at FROM public.referral_events WHERE referral_id=$1 AND physician_id=$2 ORDER BY occurred_at`,
      [referral.id, actor.userId])).rows : [];
    return { referral, events };
  });
}
