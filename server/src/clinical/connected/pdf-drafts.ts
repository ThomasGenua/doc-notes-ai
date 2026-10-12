import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { audit, chart, digest, id, parse, WorkflowError, writing } from './shared.js';
import { resolvePdfControls, type PdfField } from './pdf.js';

export const formAnswers = z.record(z.string().min(1).max(120), z.string().max(3000))
  .refine(answers => Object.keys(answers).length <= 100 && Object.values(answers).join('').length <= 50000 && Buffer.byteLength(JSON.stringify(answers),'utf8') <= 190000);
export const formReviewed = z.array(z.string().min(1).max(120)).max(100).refine(names => new Set(names).size === names.length);
export interface PdfDraft { id: string; template_id: string; patient_id: string; answers: Record<string,string>; reviewed: string[]; state: 'draft'|'discarded'; version: number; mutation_id: string; mutation_hash: string }
export function validateDraftFields(fields: PdfField[], answers: Record<string,string>, reviewed: string[]) {
  const names = new Set(fields.map(f => f.name));
  if ([...Object.keys(answers), ...reviewed].some(name => !names.has(name))) throw new WorkflowError(400, 'An answer names an unknown field.');
}
export async function pdfDraftAction(actor: Actor, action: string, raw: unknown) {
  if (action === 'drafts') {
    const body = parse(z.object({ patientId: id, cursor: id.optional() }).strict(), raw);
    return withActor(actor, async tx => {
      await chart(tx, actor, body.patientId);
      const rows = (await tx.query(`SELECT d.id,d.template_id,t.name,d.version,d.updated_at FROM public.clinic_pdf_drafts d
        JOIN public.clinic_pdf_templates t ON t.id=d.template_id AND t.physician_id=d.physician_id
        WHERE d.patient_id=$1 AND d.physician_id=$2 AND d.state='draft' AND ($3::uuid IS NULL OR d.id>$3)
        ORDER BY d.id LIMIT 21`, [body.patientId, actor.userId, body.cursor ?? null])).rows;
      return { items: rows.slice(0,20), nextCursor: rows.length>20 ? rows[19]!.id : null };
    });
  }
  if (action === 'open-draft') {
    const body = parse(z.object({ patientId: id, id, historyBefore: z.number().int().positive().optional() }).strict(), raw);
    return withActor(actor, async tx => {
      await chart(tx, actor, body.patientId);
      const row = (await tx.query<PdfDraft>('SELECT * FROM public.clinic_pdf_drafts WHERE id=$1 AND patient_id=$2 AND physician_id=$3', [body.id,body.patientId,actor.userId])).rows[0];
      if (!row) throw new WorkflowError(404, 'Form draft not found.');
      const saved = (await tx.query('SELECT id,name,fields,original FROM public.clinic_pdf_templates WHERE id=$1 AND physician_id=$2',[row.template_id,actor.userId])).rows[0];
      const template = {id:saved.id,name:saved.name,fields:await resolvePdfControls(saved.original,saved.fields)};
      const versions = (await tx.query(`SELECT version,answers,reviewed,state,created_at FROM public.clinic_pdf_draft_versions
        WHERE draft_id=$1 AND physician_id=$2 AND ($3::integer IS NULL OR version<$3) ORDER BY version DESC LIMIT 21`,[row.id,actor.userId,body.historyBefore ?? null])).rows;
      return { item: row, template, versions: versions.slice(0,20), historyBefore: versions.length>20 ? versions[19]!.version : null };
    });
  }
  const body = parse(z.object({ patientId: id, templateId: id, id, version: z.number().int().nonnegative(), mutationId: id,
    answers: formAnswers, reviewed: formReviewed, discard: z.boolean().default(false) }).strict(), raw);
  return withActor(actor, async tx => {
    await chart(tx,actor,body.patientId); await writing(tx);
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`pdf-draft:${actor.userId}:${body.id}`]);
    const template = (await tx.query<{ fields: PdfField[] }>('SELECT fields FROM public.clinic_pdf_templates WHERE id=$1 AND physician_id=$2',[body.templateId,actor.userId])).rows[0];
    if (!template) throw new WorkflowError(404,'PDF template not found.');
    validateDraftFields(template.fields,body.answers,body.reviewed);
    const prior = (await tx.query<PdfDraft>('SELECT * FROM public.clinic_pdf_drafts WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR UPDATE',[body.id,body.patientId,actor.userId])).rows[0];
    const hash = digest(body);
    if (prior?.mutation_id===body.mutationId) {
      if (prior.mutation_hash!==hash) throw new WorkflowError(409,'This retry ID names different content.');
      return { item: prior };
    }
    if ((prior?.version ?? 0)!==body.version || (prior && (prior.template_id!==body.templateId || prior.state!=='draft')))
      throw new WorkflowError(409,'This form changed on another screen. Your unsaved answers are kept here. Open the saved version before retrying.');
    const values = [body.id,actor.userId,body.patientId,body.templateId,JSON.stringify(body.answers),JSON.stringify(body.reviewed),body.discard?'discarded':'draft',body.mutationId,hash];
    const item = prior
      ? (await tx.query<PdfDraft>(`UPDATE public.clinic_pdf_drafts SET answers=$5::jsonb,reviewed=$6::jsonb,state=$7,version=version+1,mutation_id=$8,mutation_hash=$9,updated_at=now()
          WHERE id=$1 AND physician_id=$2 AND patient_id=$3 AND template_id=$4 RETURNING *`,values)).rows[0]!
      : (await tx.query<PdfDraft>(`INSERT INTO public.clinic_pdf_drafts(id,physician_id,patient_id,template_id,answers,reviewed,state,version,mutation_id,mutation_hash)
          VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,1,$8,$9) RETURNING *`,values)).rows[0]!;
    await tx.query(`INSERT INTO public.clinic_pdf_draft_versions(draft_id,physician_id,patient_id,version,answers,reviewed,state)
      VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`,[item.id,actor.userId,body.patientId,item.version,JSON.stringify(item.answers),JSON.stringify(item.reviewed),item.state]);
    await audit(tx,actor,body.patientId,'original_pdf_draft_saved',item.id,{version:item.version,state:item.state});
    return { item };
  });
}
