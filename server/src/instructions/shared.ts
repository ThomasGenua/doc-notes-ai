import type { PoolClient } from 'pg';
import type { Actor } from '../db.js';

export class InstructionError extends Error { constructor(public status: number, message: string) { super(message); } }
export const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export async function requireInstructionChart(tx: Pick<PoolClient, 'query'>, actor: Actor, patientId: unknown, noteId?: unknown): Promise<void> {
  if (!uuid(patientId) || (noteId != null && !uuid(noteId))) throw new InstructionError(400, 'Invalid chart reference');
  const patient = await tx.query('SELECT id FROM public.patients WHERE id=$1 AND physician_id=$2 AND archived_at IS NULL', [patientId, actor.userId]);
  if (!patient.rowCount) throw new InstructionError(404, 'Active chart not found');
  if (noteId) {
    const note = await tx.query('SELECT id FROM public.patient_notes WHERE id=$1 AND patient_id=$2 AND physician_id=$3', [noteId, patientId, actor.userId]);
    if (!note.rowCount) throw new InstructionError(403, 'Note does not belong to this chart');
  }
}

export async function lockDraftScope(tx: Pick<PoolClient, 'query'>, actor: Actor, patientId: string, noteId?: string | null): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['instruction-draft:' + actor.userId + ':' + patientId + ':' + (noteId ?? '')]);
}
