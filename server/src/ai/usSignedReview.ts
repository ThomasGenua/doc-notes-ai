import { z } from 'zod';
import type { Actor, Executor } from '../db.js';

export const usBillingEnabled = () => process.env.ENABLE_US_BILLING === '1';
export const cptCode = z.string().regex(/^\d{4}[0-9A-Z]$/);
const icdCode = z.string().regex(/^[A-Z]\d[A-Z0-9](?:\.[A-Z0-9]{1,4})?$/);
const evidence = z.string().trim().min(1).max(600);
const diagnosis = z.object({ system: z.literal('ICD-10-CM'), code: icdCode, quote: evidence }).strict();
const procedure = z.object({ system: z.literal('CPT'), code: cptCode, quote: evidence }).strict();
export const suggestion = z.discriminatedUnion('system', [diagnosis, procedure]);
export const confirmedReview = z.object({
  date: z.iso.date(),
  pos: z.string().regex(/^\d{2}$/),
  codes: z.array(z.discriminatedUnion('system', [diagnosis, procedure.extend({
    modifiers: z.array(z.string().regex(/^[A-Z0-9]{2}$/)).max(4),
    units: z.number().int().positive().max(999),
  })])).min(1).max(40),
}).strict();

export type Review = z.infer<typeof confirmedReview>;
export function supportedSuggestions(raw: unknown, note: string, candidates: string[]) {
  const rows = z.object({ suggestions: z.array(z.unknown()).max(40) }).safeParse(raw);
  if (!rows.success) return [];
  return rows.data.suggestions.flatMap(row => {
    const result = suggestion.safeParse(row);
    if (!result.success || !note.includes(result.data.quote)) return [];
    if (result.data.system === 'CPT' && !candidates.includes(result.data.code)) return [];
    return [result.data];
  });
}

export async function signedReview(tx: Executor, actor: Actor, noteId: string) {
  const { rows } = await tx.query<{ note_id: string; practice_id: string; patient_id: string; notes: string; revision: number; confirmed: Review | null }>(
    `SELECT r.note_id,r.practice_id,n.patient_id,n.notes,r.revision,r.confirmed
       FROM private.us_signed_reviews r JOIN public.patient_notes n ON n.id=r.note_id
       JOIN public.patients pt ON pt.id=n.patient_id AND pt.physician_id=n.physician_id
       JOIN private.preferred_practice($1) p ON p.id=r.practice_id
      WHERE r.note_id=$2 AND r.physician_id=$1 AND n.physician_id=$1 AND n.signed_by=$1
        AND n.signed_at IS NOT NULL AND n.status='approved' AND n.notes IS NOT NULL
        AND p.country='US' AND p.member_role IN ('owner','admin','provider')`, [actor.userId,noteId]);
  return rows[0];
}

export async function auditReview(tx: Executor, actor: Actor, noteId: string, patientId: string, action: 'view'|'update'|'export', event: string, revision: number) {
  await tx.query(`INSERT INTO public.audit_logs (physician_id,actor_id,patient_id,record_id,table_name,action,new_values)
    VALUES ($1,$1,$2,$3,'us_signed_reviews',$4,$5::jsonb)`,
    [actor.userId,patientId,noteId,action,JSON.stringify({ event, revision })]);
}
