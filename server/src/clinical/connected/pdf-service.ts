import { z } from 'zod';
import { createHash } from 'node:crypto';
import { withActor, type Actor } from '../../db.js';
import { checkProposal } from '../../forms/evidence.js';
import { FORM_DRAFTING_SYSTEM_PROMPT } from '../../forms/prompt.js';
import { audit, chart, digest, id, parse, WorkflowError, writing } from './shared.js';
import { fillOriginalPdf, inspectPdf, resolvePdfControls, pdfFields, type PdfField } from './pdf.js';
import { groundedModel, selection } from './sources.js';
import { pdfDraftAction, formAnswers, formReviewed } from './pdf-drafts.js';
import {PUBLIC_FORM_EXAMPLES,BLOCKED_PUBLIC_FORMS,publicExampleForHash,validatePublicFormAnswers} from './public-form-examples.js';

const originalInput = z.string().min(8).max(4194304).regex(/^[A-Za-z0-9+/]*={0,2}$/);
interface Template { id: string; name: string; original: Buffer; source_hash: string; fields: PdfField[] }
const RENDERER_VERSION = 'original-pdf-v2'; // Transparent positioned controls, including checkboxes.
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
export async function pdfAction(actor: Actor, action: string, raw: unknown) {
  if(action==='public-examples'){parse(z.object({}).strict(),raw);return {items:PUBLIC_FORM_EXAMPLES.map(({fields:_fields,exclusiveGroups:_groups,...e})=>e),blocked:BLOCKED_PUBLIC_FORMS};}
  if (['drafts','open-draft','save-draft'].includes(action)) return pdfDraftAction(actor,action,raw);
  if (action === 'history') {
    const body = parse(z.object({ patientId: id, cursor: id.optional() }).strict(),raw);
    return withActor(actor,async tx => {
      await chart(tx,actor,body.patientId);
      const rows = (await tx.query(`SELECT c.id,c.template_id,c.created_at,c.rendered_sha256,c.renderer_version,(c.rendered_pdf IS NOT NULL) AS archived,t.name FROM public.clinic_pdf_copies c
        JOIN public.clinic_pdf_templates t ON t.id=c.template_id AND t.physician_id=c.physician_id
        WHERE c.patient_id=$1 AND c.physician_id=$2 AND ($3::uuid IS NULL OR c.id>$3) ORDER BY c.id LIMIT 21`,[body.patientId,actor.userId,body.cursor ?? null])).rows;
      return { items: rows.slice(0,20), nextCursor: rows.length>20 ? rows[19]!.id : null };
    });
  }
  if (action === 'reexport') {
    const body = parse(z.object({ patientId: id, id }).strict(),raw);
    const copy = await withActor(actor,async tx => {
      await chart(tx,actor,body.patientId);
      const row = (await tx.query(`SELECT c.answers,c.rendered_pdf,c.rendered_sha256,c.created_at,c.renderer_version,t.original,t.fields FROM public.clinic_pdf_copies c
        JOIN public.clinic_pdf_templates t ON t.id=c.template_id AND t.physician_id=c.physician_id
        WHERE c.id=$1 AND c.patient_id=$2 AND c.physician_id=$3`,[body.id,body.patientId,actor.userId])).rows[0];
      if (!row) throw new WorkflowError(404,'Reviewed form not found.');
      await audit(tx,actor,body.patientId,'original_pdf_reexport_prepared',body.id);
      return row;
    });
    const bytes: Buffer = copy.rendered_pdf ?? await fillOriginalPdf(copy.original,copy.fields,copy.answers,true);
    if (copy.rendered_pdf && sha256(bytes)!==copy.rendered_sha256) throw new WorkflowError(409,'Archived PDF integrity check failed.');
    return { pdfBase64:bytes.toString('base64'),fileName:'reviewed-original-form.pdf', archived:Boolean(copy.rendered_pdf),
      sha256:sha256(bytes),approvedAt:copy.created_at,rendererVersion:copy.renderer_version };
  }
  if (action === 'inspect') {
    const body = parse(z.object({ original: originalInput }).strict(), raw);
    const inspected=await inspectPdf(Buffer.from(body.original, 'base64'));
    const example=publicExampleForHash(inspected.hash);
    return {...inspected,publicExample:example?{title:example.title,checkedOn:example.checkedOn,manualRequirements:example.manualRequirements,fields:example.fields}:null};
  }
  if (action === 'list') return withActor(actor, async tx => ({ items: (await tx.query('SELECT id,name,fields,created_at FROM public.clinic_pdf_templates WHERE physician_id=$1 ORDER BY created_at DESC,id LIMIT 101', [actor.userId])).rows.slice(0, 100), scope: '100 most recent templates; existing templates are immutable.' }));
  if (action === 'save') {
    const body = parse(z.object({ id, name: z.string().trim().min(1).max(160), original: originalInput, fields: pdfFields, blankConfirmed: z.literal(true) }).strict(), raw);
    const bytes = Buffer.from(body.original, 'base64'); const inspected = await inspectPdf(bytes);
    await fillOriginalPdf(bytes, body.fields, {}, false);
    return withActor(actor, async tx => {
      await writing(tx);
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`pdf-template:${actor.userId}:${body.id}`]);
      const existing = (await tx.query<Template>('SELECT * FROM public.clinic_pdf_templates WHERE id=$1 AND physician_id=$2', [body.id, actor.userId])).rows[0];
      if (existing) {
        if (existing.source_hash !== inspected.hash || digest(existing.fields) !== digest(body.fields) || existing.name !== body.name) throw new WorkflowError(409, 'This template ID already names different content.');
        return { id: existing.id };
      }
      await tx.query('INSERT INTO public.clinic_pdf_templates(id,physician_id,name,original,source_hash,fields) VALUES($1,$2,$3,$4,$5,$6::jsonb)', [body.id, actor.userId, body.name, bytes, inspected.hash, JSON.stringify(body.fields)]);
      await audit(tx, actor, null, 'pdf_template_saved', body.id);
      return { id: body.id };
    });
  }
  const reference = parse(z.object({ patientId: id, templateId: id }).passthrough(), raw);
  const template = await withActor(actor, async tx => {
    await chart(tx, actor, reference.patientId);
    const row = (await tx.query<Template>('SELECT * FROM public.clinic_pdf_templates WHERE id=$1 AND physician_id=$2', [reference.templateId, actor.userId])).rows[0];
    if (!row) throw new WorkflowError(404, 'PDF template not found.');
    return row;
  });
  if (action === 'template') return {template:{id:template.id,name:template.name,fields:await resolvePdfControls(template.original,template.fields)}};
  if (action === 'original') return { original: template.original.toString('base64'), ...await inspectPdf(template.original) };
  if (action === 'draft') {
    const body = parse(z.object({ patientId: id, templateId: id, sources: selection }).strict(), raw);
    const fields = template.fields.filter(field => field.answerKind === 'factual');
    if (!fields.length) throw new WorkflowError(400, 'No factual fields were selected for drafting. Judgment fields must be written by the clinician.');
    const result = await groundedModel(actor, body.patientId, body.sources, 'ai:original-pdf-draft', FORM_DRAFTING_SYSTEM_PROMPT,
      { fields: fields.map(field => ({ id: field.name, label: field.label, answerKind: 'factual' })), output: 'Return {proposals:[{fieldId,value,evidence:[{sourceId,excerpt,origin}],conflict,limitation}]}.' });
    const output = result.output as { proposals?: unknown[] };
    const allowed = new Set(fields.map(field => field.name));
    const proposals = (Array.isArray(output?.proposals) ? output.proposals.slice(0, 100) : [])
      .map(value => checkProposal((value ?? {}) as Record<string, unknown>, result.sources, allowed)).filter(Boolean);
    return { proposals, hash: result.hash, sources: result.sources.map(source => ({ id: source.id, label: source.label, date: source.sourceDate })) };
  }
  if (action !== 'preview' && action !== 'export') throw new WorkflowError(400, 'Unknown PDF action.');
  const body = parse(z.object({ patientId: id, templateId: id, id, answers: formAnswers,
    reviewed: formReviewed, approved: z.boolean() }).strict(), raw);
  validatePublicFormAnswers(template.source_hash,body.answers);
  if (action === 'export' && (!body.approved || template.fields.some(field => !body.reviewed.includes(field.name)))) throw new WorkflowError(409, 'Review every field and approve this exact content before exporting.');
  let bytes:Buffer = await fillOriginalPdf(template.original, template.fields, body.answers, action === 'export');
  if (bytes.length>16*1024*1024) throw new WorkflowError(413,'Rendered PDF exceeds the archive size limit.');
  await withActor(actor, async tx => {
    await chart(tx, actor, body.patientId); await writing(tx);
    if (action === 'export') {
      const hash = digest({ templateId: body.templateId, patientId: body.patientId, answers: body.answers });
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`pdf-copy:${actor.userId}:${body.id}`]);
      const prior = (await tx.query<{ content_hash: string; rendered_pdf:Buffer|null; rendered_sha256:string|null }>('SELECT content_hash,rendered_pdf,rendered_sha256 FROM public.clinic_pdf_copies WHERE id=$1 AND physician_id=$2', [body.id, actor.userId])).rows[0];
      if (prior && prior.content_hash !== hash) throw new WorkflowError(409, 'This export ID has already been used for different answers.');
      if (prior?.rendered_pdf) {
        if (sha256(prior.rendered_pdf)!==prior.rendered_sha256) throw new WorkflowError(409,'Archived PDF integrity check failed.');
        bytes=prior.rendered_pdf;
      } else if (prior) throw new WorkflowError(409,'This legacy copy has no archived binary. Use completed history to regenerate it.');
      else {
        // Catalog withdrawal/supersession blocks new completions, not historical
        // reexports. Serialize with catalog changes so a concurrent withdrawal wins.
        const families=(await tx.query('SELECT DISTINCT family_id FROM public.care_catalog WHERE template_id=$1 AND physician_id=$2 ORDER BY family_id',[template.id,actor.userId])).rows;
        for(const family of families)await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`care-catalog:${actor.userId}:${family.family_id}`]);
        if(families.length && !(await tx.query(`SELECT c.id FROM public.care_catalog c WHERE c.template_id=$1 AND c.physician_id=$2 AND NOT c.withdrawn
          AND NOT EXISTS(SELECT 1 FROM public.care_catalog n WHERE n.family_id=c.family_id AND n.physician_id=c.physician_id AND n.version>c.version) LIMIT 1`,[template.id,actor.userId])).rowCount)
          throw new WorkflowError(409,'This catalog template was withdrawn or replaced. Use a current reviewed version for new completions. Historical copies remain available.');
        await tx.query('INSERT INTO public.clinic_pdf_copies(id,physician_id,patient_id,template_id,answers,content_hash,rendered_pdf,rendered_sha256,renderer_version) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9)', [body.id, actor.userId, body.patientId, template.id, JSON.stringify(body.answers), hash,bytes,sha256(bytes),RENDERER_VERSION]);
      }
    }
    await audit(tx, actor, body.patientId, action === 'export' ? 'original_pdf_export_prepared' : 'original_pdf_preview_prepared', body.id, { template_id: template.id, source_hash: template.source_hash });
  });
  return { pdfBase64: bytes.toString('base64'), fileName: action === 'export' ? 'reviewed-original-form.pdf' : 'unapproved-form-preview.pdf', approved: action === 'export',archived:action==='export',sha256:sha256(bytes) };
}
