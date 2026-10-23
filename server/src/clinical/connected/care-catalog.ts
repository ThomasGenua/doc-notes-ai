import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { audit, chart, digest, id, parse, WorkflowError, writing } from './shared.js';
import { calendarDay } from './daily-shared.js';
import type { PdfField } from './pdf.js';

// Public source references, not product endorsement, clinic approval, or a promise
// that an arbitrary government PDF passes this application's strict PDF validator.
export const PUBLIC_FORM_REFERENCES = [
  { key:'ontario-4422-84',name:'4422-84 — Ontario Laboratory Requisition',revision:'2026/04',
    sourceUrl:'https://forms.mgcs.gov.on.ca/en/dataset/014-4422-84/resource/76306080-2495-46a2-a9b0-80e371ec4eca',
    checkedOn:'2026-10-22',status:'unsupported — encrypted; exceeds mapped-field limit' },
  { key: 'cra-t2201-en', name: 'T2201 — Disability Tax Credit Certificate (English)', revision: '23e',
    sourceUrl: 'https://www.canada.ca/en/revenue-agency/services/forms-publications/forms/t2201.html',
    checkedOn: '2026-10-20', status: 'reference-only' },
  { key: 'cra-t2201-fr', name: 'T2201 — Certificat pour le crédit d’impôt pour personnes handicapées (français)', revision: '23f',
    sourceUrl: 'https://www.canada.ca/fr/agence-revenu/services/formulaires-publications/formulaires/t2201.html',
    checkedOn: '2026-10-20', status: 'reference-only' },
  { key: 'cpp-isp2519-en', name: 'ISP-2519 — Medical Report for Canada Pension Plan Disability Benefits', revision: '2026-09-01',
    sourceUrl: 'https://catalogue.servicecanada.gc.ca/apps/EForms/pdf/en/ISP-2519.pdf',
    checkedOn: '2026-10-20', status: 'reference-only' },
  { key: 'ontario-on00511', name: 'ON00511 — Referral for Tertiary Medical Consultation Service',
    revision: 'Verify current revision with destination',
    sourceUrl: 'https://forms.mgcs.gov.on.ca/en/dataset/on00511/resource/be2305db-f7c2-429b-bb42-c16ab66bf322',
    checkedOn: '2026-10-20', status: 'reference-only' },
] as const;
export const sourceUrl = z.string().url().max(1000).refine(value => {
  const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password;
});
export async function careCatalogAction(actor: Actor, action: string, raw: unknown): Promise<unknown> {
  if (action === 'list') {
    const body = parse(z.object({ kind: z.enum(['form', 'referral']), cursor: id.optional() }).strict(), raw);
    return withActor(actor, async tx => {
      const rows = (await tx.query(`SELECT c.id,c.family_id,c.version,c.kind,c.name,c.source_url,c.revision,c.verified_on::text,c.template_id,c.requirements,
        c.verified_on<public.clinic_today()-90 AS recheck_due FROM public.care_catalog c
        WHERE c.physician_id=$1 AND c.kind=$2 AND NOT c.withdrawn AND ($3::uuid IS NULL OR c.family_id>$3)
        AND NOT EXISTS(SELECT 1 FROM public.care_catalog newer WHERE newer.family_id=c.family_id AND newer.physician_id=c.physician_id AND newer.version>c.version)
        ORDER BY c.family_id LIMIT 21`, [actor.userId, body.kind, body.cursor ?? null])).rows;
      return { items: rows.slice(0, 20), nextCursor: rows.length > 20 ? rows[19].family_id : null, references: body.kind === 'form' ? PUBLIC_FORM_REFERENCES : [] };
    });
  }
  if (action === 'save') {
    const body = parse(z.object({ id, previousId: id.nullable(), kind: z.enum(['form', 'referral']), name: z.string().trim().min(1).max(180),
      sourceUrl, revision: z.string().trim().min(1).max(120), verifiedOn: calendarDay, templateId: id.nullable(),
      requirements: z.array(z.string().trim().min(1).max(500)).max(30), confirmed: z.literal(true) }).strict(), raw);
    return withActor(actor, async tx => {
      await writing(tx);
      const hash = digest(body), prior = (await tx.query('SELECT request_hash FROM public.care_catalog WHERE id=$1 AND physician_id=$2', [body.id, actor.userId])).rows[0];
      if (prior) { if (prior.request_hash !== hash) throw new WorkflowError(409, 'This catalog retry names different content.'); return { id: body.id }; }
      const day = (await tx.query('SELECT public.clinic_today()::text AS day')).rows[0].day;
      if (body.verifiedOn > day) throw new WorkflowError(400, 'Verification cannot be dated in the future.');
      let family = body.id, version = 1;
      if (body.previousId) {
        const previous = (await tx.query('SELECT family_id,version,kind FROM public.care_catalog WHERE id=$1 AND physician_id=$2 AND NOT withdrawn', [body.previousId, actor.userId])).rows[0];
        if (!previous || previous.kind !== body.kind) throw new WorkflowError(404, 'Previous catalog entry not found.');
        family = previous.family_id; version = previous.version + 1;
      }
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`care-catalog:${actor.userId}:${family}`]);
      const retry = (await tx.query('SELECT request_hash FROM public.care_catalog WHERE id=$1 AND physician_id=$2', [body.id, actor.userId])).rows[0];
      if (retry) { if (retry.request_hash !== hash) throw new WorkflowError(409, 'This catalog retry names different content.'); return { id: body.id }; }
      const latest = (await tx.query('SELECT version,withdrawn FROM public.care_catalog WHERE family_id=$1 AND physician_id=$2 ORDER BY version DESC LIMIT 1', [family, actor.userId])).rows[0];
      if (latest?.withdrawn || (latest?.version ?? 0) !== version - 1) throw new WorkflowError(409, 'The catalog entry changed or was withdrawn. Reload before publishing a new version.');
      if (body.kind === 'form' && !body.templateId) throw new WorkflowError(400, 'Select a reviewed, privately mapped blank template.');
      if (body.templateId && !(await tx.query('SELECT id FROM public.clinic_pdf_templates WHERE id=$1 AND physician_id=$2', [body.templateId, actor.userId])).rowCount) throw new WorkflowError(404, 'Blank template not found.');
      await tx.query(`INSERT INTO public.care_catalog(id,physician_id,family_id,version,kind,name,source_url,revision,verified_on,template_id,requirements,request_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)`, [body.id, actor.userId, family, version, body.kind, body.name, body.sourceUrl, body.revision, body.verifiedOn, body.templateId, JSON.stringify(body.requirements), hash]);
      await audit(tx, actor, null, 'care_catalog_saved', body.id, { kind: body.kind, version });
      return { id: body.id };
    });
  }
  if (action === 'withdraw') {
    const body = parse(z.object({ id, confirmed: z.literal(true) }).strict(), raw);
    return withActor(actor, async tx => {
      await writing(tx);
      const row = (await tx.query('SELECT family_id FROM public.care_catalog WHERE id=$1 AND physician_id=$2', [body.id, actor.userId])).rows[0];
      if (!row) throw new WorkflowError(404, 'Catalog entry not found.');
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`care-catalog:${actor.userId}:${row.family_id}`]);
      await tx.query('UPDATE public.care_catalog SET withdrawn=true WHERE family_id=$1 AND physician_id=$2 AND NOT withdrawn', [row.family_id, actor.userId]);
      await audit(tx, actor, null, 'care_catalog_withdrawn', body.id); return { withdrawn: true };
    });
  }
  if (action === 'form-context') {
    const body = parse(z.object({ patientId: id, templateId: id, cursor: id.optional() }).strict(), raw);
    return withActor(actor, async tx => {
      await chart(tx, actor, body.patientId);
      if (!(await tx.query('SELECT id FROM public.clinic_pdf_templates WHERE id=$1 AND physician_id=$2', [body.templateId, actor.userId])).rowCount) throw new WorkflowError(404, 'Blank template not found.');
      const catalog = (await tx.query(`SELECT c.name,c.revision,c.verified_on::text,c.withdrawn,c.verified_on<public.clinic_today()-90 AS recheck_due,
        EXISTS(SELECT 1 FROM public.care_catalog newer WHERE newer.family_id=c.family_id AND newer.version>c.version AND newer.physician_id=c.physician_id) AS superseded
        FROM public.care_catalog c WHERE c.template_id=$1 AND c.physician_id=$2 ORDER BY c.created_at DESC LIMIT 20`, [body.templateId, actor.userId])).rows;
      const copies = (await tx.query(`SELECT id,created_at FROM public.clinic_pdf_copies WHERE patient_id=$1 AND physician_id=$2 AND template_id=$3
        AND ($4::uuid IS NULL OR id>$4) ORDER BY id LIMIT 21`, [body.patientId, actor.userId, body.templateId, body.cursor ?? null])).rows;
      return { catalog, copies: copies.slice(0, 20), nextCursor: copies.length > 20 ? copies[19].id : null };
    });
  }
  if (action === 'compare-form') {
    const body = parse(z.object({ patientId: id, templateId: id, copyId: id }).strict(), raw);
    return withActor(actor, async tx => {
      await chart(tx, actor, body.patientId);
      const row = (await tx.query(`SELECT c.answers,c.created_at,t.fields FROM public.clinic_pdf_copies c JOIN public.clinic_pdf_templates t ON t.id=c.template_id AND t.physician_id=c.physician_id
        WHERE c.id=$1 AND c.template_id=$2 AND c.patient_id=$3 AND c.physician_id=$4`, [body.copyId, body.templateId, body.patientId, actor.userId])).rows[0];
      if (!row) throw new WorkflowError(404, 'No completed copy for this patient and exact template.');
      await audit(tx, actor, body.patientId, 'original_pdf_comparison_viewed', body.copyId);
      return { createdAt: row.created_at, fields: (row.fields as PdfField[]).map(field => ({ name: field.name, label: field.label, answerKind: field.answerKind, prior: row.answers[field.name] ?? '' })) };
    });
  }
  throw new WorkflowError(400, 'Unknown catalog action.');
}
