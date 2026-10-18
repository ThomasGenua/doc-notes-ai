import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Actor } from '../../db.js';
export type Tx = Pick<PoolClient, 'query'>;
export class WorkflowError extends Error { constructor(public status: number, message: string) { super(message); } }
function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return value;
}
export const digest = (value: unknown) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(canonical(value))).digest('hex');
export const id = z.string().uuid();
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new WorkflowError(400, 'Invalid workflow fields. Check required values and limits.');
  return result.data;
}
export async function chart(tx: Tx, actor: Actor, patientId: string) {
  const row = (await tx.query<{ id: string; current_medications: string[] | null; updated_at: Date }>(
    'SELECT id,current_medications,updated_at FROM public.patients WHERE id=$1 AND physician_id=$2 AND archived_at IS NULL FOR SHARE', [patientId, actor.userId])).rows[0];
  if (!row) throw new WorkflowError(404, 'Active chart not found.');
  return row;
}
export async function writing(tx: Tx) { await tx.query("SET LOCAL app.connected_workflow_write='on'"); }
export async function audit(tx: Tx, actor: Actor, patientId: string | null, action: string, recordId: string, metadata: Record<string, unknown> = {}) {
  const table = action==='clinic_action_linked' ? 'clinic_action_links'
    : action==='document_message_draft_saved' ? 'document_message_drafts'
    : action.startsWith('document_message') ? 'document_message_releases'
    : action==='document_intake_filed' ? 'document_intake_filings'
    : action.startsWith('document_intake') ? 'document_intakes'
    : action.startsWith('referral_exception') ? 'referral_exceptions'
    : action.startsWith('document_action') ? 'document_action_reviews'
    : ['pdf_template_published','pdf_template_withdrawn'].includes(action) ? 'clinic_pdf_publications'
    : action.startsWith('pdf_template') ? 'clinic_pdf_templates'
    : action.startsWith('original_pdf_draft') ? 'clinic_pdf_drafts'
    : action.startsWith('original_pdf') ? 'clinic_pdf_copies'
    : action.startsWith('intake') ? 'visit_intakes'
    : action.startsWith('medication') ? 'medication_comparison_reviews' : 'result_followthrough';
  await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
    VALUES($1,$1,'update',$2,$3,$4,$5::jsonb)`, [actor.userId, table, recordId, patientId, JSON.stringify({ workflow: action, ...metadata })]);
}
