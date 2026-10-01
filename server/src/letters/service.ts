import { z } from 'zod';
import { withActor, type Actor } from '../db.js';
import { InstructionError, uuid } from '../instructions/shared.js';

export const letterInput = z.object({
  id: z.string().uuid(), patientId: z.string().uuid(),
  kind: z.enum(['referral_letter', 'work_note']),
  title: z.string().trim().min(1).max(300),
  text: z.string().min(1).max(100000).refine(value => value.trim().length > 0),
  fileName: z.string().min(1).max(200).regex(/^[^/\\\r\n]+\.txt$/),
  recipient: z.string().max(300),
}).strict();

/** A client-generated ID retries the same immutable snapshot, never replaces it. */
export async function letterAction(actor: Actor, action: string, body: Record<string, unknown>) {
  if (!['save', 'list', 'get'].includes(action)) throw new InstructionError(400, 'Unknown letter action');
  if (!uuid(body.patientId)) throw new InstructionError(400, 'Invalid chart reference');
  if (action === 'get' && !uuid(body.id)) throw new InstructionError(400, 'Invalid letter reference');
  if (action === 'list' && body.before != null && !uuid(body.before)) throw new InstructionError(400, 'Invalid history cursor');
  const parsed = action === 'save' ? letterInput.safeParse(body) : null;
  if (parsed && !parsed.success) throw new InstructionError(400, 'Invalid letter snapshot');
  return withActor(actor, async tx => {
    // History stays readable for an archived chart. New snapshots require an active chart.
    const patient = (await tx.query<{ first_name: string; last_name: string; archived_at: Date | null }>(
      'SELECT first_name,last_name,archived_at FROM public.patients WHERE id=$1 AND physician_id=$2 FOR SHARE',
      [body.patientId, actor.userId])).rows[0];
    if (!patient) throw new InstructionError(404, 'Chart not found');
    if (action === 'list') {
      const rows = (await tx.query(`SELECT id,kind,title,created_at,content_hash FROM public.chart_letters
        WHERE patient_id=$1 AND physician_id=$2
        AND ($3::uuid IS NULL OR (created_at,id) < (SELECT created_at,id FROM public.chart_letters WHERE id=$3 AND patient_id=$1 AND physician_id=$2))
        ORDER BY created_at DESC,id DESC LIMIT 51`, [body.patientId, actor.userId, body.before ?? null])).rows;
      return { items: rows.slice(0, 50), next: rows.length > 50 ? rows[49].id : null };
    }
    if (action === 'get') {
      const row = (await tx.query('SELECT * FROM public.chart_letters WHERE id=$1 AND patient_id=$2 AND physician_id=$3', [body.id, body.patientId, actor.userId])).rows[0];
      if (!row) throw new InstructionError(404, 'Saved letter not found');
      await tx.query(`INSERT INTO public.audit_logs (physician_id,actor_id,action,table_name,record_id,patient_id)
        VALUES($1,$1,'view','chart_letters',$2,$3)`, [actor.userId, row.id, body.patientId]);
      return row;
    }
    const value = parsed!.data!;
    if (patient.archived_at) throw new InstructionError(409, 'Reactivate the chart before saving another letter');
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`chart-letter:${value.id}`]);
    const prior = (await tx.query('SELECT * FROM public.chart_letters WHERE id=$1 AND physician_id=$2', [value.id, actor.userId])).rows[0];
    if (prior) {
      if (prior.patient_id !== value.patientId || prior.kind !== value.kind || prior.title !== value.title || prior.text !== value.text || prior.file_name !== value.fileName || prior.recipient !== value.recipient)
        throw new InstructionError(409, 'Snapshot ID already used for different contents');
      return prior;
    }
    const row = (await tx.query(`INSERT INTO public.chart_letters
      (id,physician_id,patient_id,patient_name,kind,title,text,file_name,recipient,content_hash)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'') RETURNING *`,
    [value.id, actor.userId, value.patientId, `${patient.first_name} ${patient.last_name}`, value.kind, value.title, value.text, value.fileName, value.recipient])).rows[0];
    // Never include the letter's words, title or recipient in the audit row.
    await tx.query(`INSERT INTO public.audit_logs (physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
      VALUES($1,$1,'create','chart_letters',$2,$3,$4::jsonb)`, [actor.userId, row.id, value.patientId, JSON.stringify({ kind: value.kind, content_hash: row.content_hash })]);
    return row;
  });
}
