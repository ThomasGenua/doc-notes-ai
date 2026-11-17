import type { PoolClient } from 'pg';
import { withActor, type Actor } from '../db.js';
import { config } from '../config.js';
import { InstructionError, uuid } from '../instructions/shared.js';
import { letterInput } from './validation.js';
import { claimsAttachment, LETTER_ATTACHMENT_MAX_BYTES, LETTER_ATTACHMENT_TYPES, type FrozenAttachment } from './attachments.js';
import { letterDraftAction } from './drafts.js';
import { contactAction } from './contacts.js';
import { checkedImage, readPresentation } from './letterhead.js';
import { composeLetterPdf, type LetterPresentation } from '../clinical/letter-pdf.js';
import { confirmRecipient, recordReferralReport, referralForLetter, reviewReferralReport, startReferral } from './referral-link.js';

const WORKFLOW = new Set([
  'draft-load', 'draft-save', 'draft-discard', 'draft-list', 'draft-today', 'draft-for-note',
  'contact-list', 'contact-save', 'contact-archive', 'contact-restore',
  'letterhead-load', 'letterhead-save', 'signature-save',
  'start-referral', 'referral-for-letter', 'record-report', 'review-report', 'confirm-recipient', 'pdf', 'preview-pdf',
]);

/** A client-generated ID retries the same immutable snapshot, never replaces it. */
export async function letterAction(actor: Actor, action: string, body: Record<string, unknown>) {
  if (WORKFLOW.has(action)) return workflow(actor, action, body);
  if (!['save', 'list', 'get'].includes(action)) throw new InstructionError(400, 'Unknown letter action');
  if (!uuid(body.patientId)) throw new InstructionError(400, 'Invalid chart reference');
  if (action === 'get' && !uuid(body.id)) throw new InstructionError(400, 'Invalid letter reference');
  if (action === 'list' && body.before != null && !uuid(body.before)) throw new InstructionError(400, 'Invalid history cursor');
  const parsed = action === 'save' ? letterInput.safeParse(body) : null;
  if (parsed && !parsed.success) throw new InstructionError(400, 'Invalid letter snapshot');
  return withActor(actor, async tx => {
    const patient = (await tx.query<{ first_name: string; last_name: string; archived_at: Date | null }>(
      'SELECT first_name,last_name,archived_at FROM public.patients WHERE id=$1 AND physician_id=$2 FOR SHARE',
      [body.patientId, actor.userId])).rows[0];
    if (!patient) throw new InstructionError(404, 'Chart not found');
    if (action === 'list') return listLetters(tx, actor, body);
    if (action === 'get') {
      const row = (await tx.query('SELECT * FROM public.chart_letters WHERE id=$1 AND patient_id=$2 AND physician_id=$3', [body.id, body.patientId, actor.userId])).rows[0];
      if (!row) throw new InstructionError(404, 'Saved letter not found');
      await tx.query(`INSERT INTO public.audit_logs (physician_id,actor_id,action,table_name,record_id,patient_id)
        VALUES($1,$1,'view','chart_letters',$2,$3)`, [actor.userId, row.id, body.patientId]);
      return row;
    }
    const value = parsed!.data!;
    if (patient.archived_at) throw new InstructionError(409, 'Reactivate the chart before saving another letter');
    if (value.kind === 'work_note' && (value.attachmentIds?.length ?? 0) > 0) throw new InstructionError(400, 'A work or school note does not include chart documents');
    const attachments = await freezeAttachments(tx, actor, value.patientId, value.attachmentIds ?? []);
    if (claimsAttachment(value.text) && attachments.length === 0) {
      throw new InstructionError(400, 'The letter says records are attached, but no document was included');
    }
    const formDraftId = value.kind === 'completed_form' && typeof value.fields?.formDraftId === 'string' && uuid(value.fields.formDraftId)
      ? value.fields.formDraftId : null;
    if (formDraftId) {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`completed-form:${actor.userId}:${formDraftId}`]);
      const same = (await tx.query(
        `SELECT * FROM public.chart_letters
          WHERE physician_id=$1 AND patient_id=$2 AND kind='completed_form' AND text=$3 AND fields->>'formDraftId'=$4
          ORDER BY created_at DESC LIMIT 1`,
        [actor.userId, value.patientId, value.text, formDraftId])).rows[0];
      if (same) return same;
    }
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`chart-letter:${value.id}`]);
    const prior = (await tx.query('SELECT * FROM public.chart_letters WHERE id=$1 AND physician_id=$2', [value.id, actor.userId])).rows[0];
    const attachmentKey = attachments.map(item => item.documentId).join(',');
    if (prior) {
      const priorKey = Array.isArray(prior.attachment_manifest) ? prior.attachment_manifest.map((item: FrozenAttachment) => item.documentId).join(',') : '';
      if (prior.patient_id !== value.patientId || prior.kind !== value.kind || prior.title !== value.title || prior.text !== value.text
        || prior.file_name !== value.fileName || prior.recipient !== value.recipient || priorKey !== attachmentKey
        || Boolean(prior.signature_applied) !== Boolean(value.applySignature) || (prior.document_language ?? 'en') !== (value.documentLanguage ?? 'en')) {
        throw new InstructionError(409, 'Snapshot ID already used for different contents');
      }
      return prior;
    }
    if (value.derivedFromId) {
      const source = (await tx.query('SELECT id FROM public.chart_letters WHERE id=$1 AND patient_id=$2 AND physician_id=$3',
        [value.derivedFromId, value.patientId, actor.userId])).rows[0];
      if (!source) throw new InstructionError(404, 'Saved letter not found');
    }
    if (value.sourceNoteId) {
      const note = (await tx.query('SELECT id FROM public.patient_notes WHERE id=$1 AND patient_id=$2 AND physician_id=$3',
        [value.sourceNoteId, value.patientId, actor.userId])).rows[0];
      if (!note) throw new InstructionError(404, 'The source note is not on this chart');
    }
    const presentation = await readPresentation(tx, actor.userId);
    let signature: string | null = null;
    if (value.applySignature) {
      signature = (await tx.query<{ image: string }>('SELECT image FROM public.physician_signature_images WHERE physician_id=$1', [actor.userId])).rows[0]?.image ?? null;
      if (!signature) throw new InstructionError(400, 'Save a signature image before applying it');
    }
    let contactSnapshot = {};
    if (value.contactId) {
      const contact = (await tx.query('SELECT id,name,organization,specialty,address,phone,fax,updated_at FROM public.referral_contacts WHERE id=$1 AND physician_id=$2',
        [value.contactId, actor.userId])).rows[0];
      if (!contact) throw new InstructionError(404, 'Recipient not found');
      contactSnapshot = contact;
      await tx.query('UPDATE public.referral_contacts SET last_used_at=now() WHERE id=$1 AND physician_id=$2', [value.contactId, actor.userId]);
    }
    const row = (await tx.query(`INSERT INTO public.chart_letters
      (id,physician_id,patient_id,patient_name,kind,title,text,file_name,recipient,content_hash,document_language,presentation,fields,
       source_note_id,derived_from_id,draft_id,contact_id,contact_snapshot,attachment_manifest,template_id,template_version,template_name,
       signature_applied,signature_image)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'',$10,$11::jsonb,$12::jsonb,$13,$14,$15,$16,$17::jsonb,$18::jsonb,$19,$20,$21,$22,$23) RETURNING *`,
    [value.id, actor.userId, value.patientId, `${patient.first_name} ${patient.last_name}`, value.kind, value.title, value.text, value.fileName,
      value.recipient, value.documentLanguage ?? 'en', JSON.stringify(presentation), JSON.stringify(value.fields ?? {}),
      value.sourceNoteId ?? null, value.derivedFromId ?? null, value.draftId ?? null, value.contactId ?? null, JSON.stringify(contactSnapshot),
      JSON.stringify(attachments), value.templateId ?? null, value.templateVersion ?? null, value.templateName ?? '',
      Boolean(value.applySignature), signature])).rows[0];
    if (attachments.length) {
      for (const item of attachments) {
        await tx.query(`INSERT INTO public.chart_letter_attachments
          (letter_id,physician_id,patient_id,document_id,position,file_name,file_type,file_size)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [row.id, actor.userId, value.patientId, item.documentId, item.position, item.fileName, item.fileType, item.fileSize]);
      }
    }
    if (value.draftId) {
      await tx.query(`UPDATE public.chart_letter_drafts SET saved_letter_id=$3, updated_at=now()
        WHERE id=$1 AND physician_id=$2 AND patient_id=$4`, [value.draftId, actor.userId, row.id, value.patientId]);
    }
    await tx.query(`INSERT INTO public.audit_logs (physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
      VALUES($1,$1,'create','chart_letters',$2,$3,$4::jsonb)`, [actor.userId, row.id, value.patientId, JSON.stringify({ kind: value.kind, content_hash: row.content_hash })]);
    return row;
  });
}

async function listLetters(tx: { query: PoolClient['query'] }, actor: Actor, body: Record<string, unknown>) {
  const kind = body.kind == null ? null : body.kind;
  if (kind != null && kind !== 'referral_letter' && kind !== 'work_note' && kind !== 'completed_form' && kind !== 'lab_requisition') throw new InstructionError(400, 'Invalid letter snapshot');
  const q = typeof body.q === 'string' && body.q.trim() ? `%${body.q.trim().replace(/[\\%_]/g, char => `\\${char}`)}%` : null;
  const from = dateOrNull(body.from);
  const to = dateOrNull(body.to);
  const rows = (await tx.query(`SELECT l.id,l.kind,l.title,l.created_at,l.content_hash,l.recipient,l.document_language,l.derived_from_id,l.source_note_id,l.template_name,
        src.created_at AS source_note_created_at,
        NULLIF(l.fields->>'seenOn', '') AS seen_on,
        CASE WHEN l.kind = 'work_note'
          AND l.fields->>'excusedFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND l.fields->>'excusedTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND l.fields->>'excusedFrom' <= l.fields->>'excusedTo'
          THEN l.fields->>'excusedFrom' END AS excused_from,
        CASE WHEN l.kind = 'work_note'
          AND l.fields->>'excusedFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND l.fields->>'excusedTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND l.fields->>'excusedFrom' <= l.fields->>'excusedTo'
          THEN l.fields->>'excusedTo' END AS excused_to,
        CASE WHEN l.kind = 'work_note'
          AND l.fields->>'excusedFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND l.fields->>'excusedTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND l.fields->>'excusedFrom' <= l.fields->>'excusedTo'
          AND l.fields->>'returnOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND l.fields->>'returnOn' > l.fields->>'excusedTo'
          THEN l.fields->>'returnOn' END AS return_on,
        CASE WHEN l.kind = 'work_note' AND l.fields->>'purpose' IN ('work', 'school', 'other')
          THEN l.fields->>'purpose' END AS purpose,
        r.id AS referral_id, r.sent_at AS referral_sent_at, r.report_received_at AS referral_report_received_at,
        r.acknowledged_at AS referral_acknowledged_at, r.provider_confirmed_at AS referral_provider_confirmed_at,
        r.recipient_confirmed_at AS referral_recipient_confirmed_at
      FROM public.chart_letters l
      LEFT JOIN public.patient_notes src
        ON src.id = l.source_note_id AND src.patient_id = l.patient_id AND src.physician_id = l.physician_id
      LEFT JOIN LATERAL (
        SELECT id, sent_at, report_received_at, acknowledged_at, provider_confirmed_at, recipient_confirmed_at
          FROM public.referrals
         WHERE chart_letter_id=l.id AND physician_id=$2 AND patient_id=$1
         ORDER BY created_at DESC LIMIT 1
      ) r ON true
      WHERE l.patient_id=$1 AND l.physician_id=$2
        AND ($3::text IS NULL OR l.kind=$3)
        AND ($4::text IS NULL OR l.title ILIKE $4 OR l.recipient ILIKE $4)
        AND (
          ($5::date IS NULL AND $6::date IS NULL)
          OR (
            ($5::date IS NULL OR (l.created_at AT TIME ZONE $8)::date >= $5::date)
            AND ($6::date IS NULL OR (l.created_at AT TIME ZONE $8)::date <= $6::date)
          )
          OR (
            l.kind = 'work_note'
            AND l.fields->>'seenOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            AND ($5::date IS NULL OR l.fields->>'seenOn' >= to_char($5::date, 'YYYY-MM-DD'))
            AND ($6::date IS NULL OR l.fields->>'seenOn' <= to_char($6::date, 'YYYY-MM-DD'))
          )
          OR (
            l.kind = 'work_note'
            AND l.fields->>'excusedFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            AND l.fields->>'excusedTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            AND l.fields->>'excusedFrom' <= l.fields->>'excusedTo'
            AND ($5::date IS NULL OR l.fields->>'excusedTo' >= to_char($5::date, 'YYYY-MM-DD'))
            AND ($6::date IS NULL OR l.fields->>'excusedFrom' <= to_char($6::date, 'YYYY-MM-DD'))
          )
          OR (
            l.kind = 'work_note'
            AND l.fields->>'excusedFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            AND l.fields->>'excusedTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            AND l.fields->>'excusedFrom' <= l.fields->>'excusedTo'
            AND l.fields->>'returnOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            AND l.fields->>'returnOn' > l.fields->>'excusedTo'
            AND ($5::date IS NULL OR l.fields->>'returnOn' >= to_char($5::date, 'YYYY-MM-DD'))
            AND ($6::date IS NULL OR l.fields->>'returnOn' <= to_char($6::date, 'YYYY-MM-DD'))
          )
        )
        AND ($7::uuid IS NULL OR (l.created_at,l.id) < (SELECT created_at,id FROM public.chart_letters WHERE id=$7 AND patient_id=$1 AND physician_id=$2))
      ORDER BY l.created_at DESC,l.id DESC LIMIT 51`,
  [body.patientId, actor.userId, kind, q, from, to, body.before ?? null, config.CLINIC_TIME_ZONE])).rows;
  return { items: rows.slice(0, 50), next: rows.length > 50 ? rows[49].id : null };
}

function dateOrNull(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new InstructionError(400, 'Invalid date filter');
  return value;
}

async function freezeAttachments(tx: { query: PoolClient['query'] }, actor: Actor, patientId: string, ids: string[]): Promise<FrozenAttachment[]> {
  if (ids.length === 0) return [];
  const unique = new Set(ids);
  if (unique.size !== ids.length) throw new InstructionError(400, 'A document was selected twice');
  const rows = (await tx.query<{ id: string; file_name: string; file_type: string | null; file_size: number | null }>(
    `SELECT id, file_name, file_type, file_size FROM public.patient_documents
      WHERE physician_id=$1 AND patient_id=$2 AND id = ANY($3::uuid[])`,
    [actor.userId, patientId, ids])).rows;
  const found = new Map(rows.map(row => [row.id, row]));
  return ids.map((id, position) => {
    const row = found.get(id);
    if (!row) throw new InstructionError(400, 'A selected document is not on this chart');
    if (!row.file_type || !LETTER_ATTACHMENT_TYPES.has(row.file_type)) throw new InstructionError(400, 'A selected document is not an allowed file type');
    if (!row.file_size || row.file_size > LETTER_ATTACHMENT_MAX_BYTES) throw new InstructionError(400, 'A selected document is missing or too large');
    return { documentId: row.id, position, fileName: row.file_name, fileType: row.file_type, fileSize: Number(row.file_size) };
  });
}

async function workflow(actor: Actor, action: string, body: Record<string, unknown>) {
  if (action.startsWith('draft-')) return letterDraftAction(actor, action, body);
  if (action.startsWith('contact-')) return contactAction(actor, action, body);
  if (action === 'start-referral') return startReferral(actor, body);
  if (action === 'referral-for-letter') return referralForLetter(actor, body);
  if (action === 'record-report') return recordReferralReport(actor, body);
  if (action === 'review-report') return reviewReferralReport(actor, body);
  if (action === 'confirm-recipient') return confirmRecipient(actor, body);
  if (action === 'letterhead-load' || action === 'letterhead-save' || action === 'signature-save') return letterheadAction(actor, action, body);
  if (action === 'pdf' || action === 'preview-pdf') return pdfAction(actor, action, body);
  throw new InstructionError(400, 'Unknown letter action');
}

async function letterheadAction(actor: Actor, action: string, body: Record<string, unknown>) {
  return withActor(actor, async tx => {
    if (action === 'letterhead-load') {
      const presentation = await readPresentation(tx, actor.userId);
      const signature = Boolean((await tx.query('SELECT 1 FROM public.physician_signature_images WHERE physician_id=$1', [actor.userId])).rowCount);
      return { presentation, signatureSaved: signature };
    }
    if (action === 'signature-save') {
      const image = checkedImage(body.image, 'Signature image');
      if (!image) throw new InstructionError(400, 'Signature image must be a small PNG or JPEG');
      await tx.query(`INSERT INTO public.physician_signature_images (physician_id, image) VALUES ($1,$2)
        ON CONFLICT (physician_id) DO UPDATE SET image=EXCLUDED.image, updated_at=now()`, [actor.userId, image]);
      return { saved: true };
    }
    const text = (value: unknown, max: number) => {
      if (value == null) return '';
      if (typeof value !== 'string' || value.length > max) throw new InstructionError(400, 'Invalid letterhead');
      return value.trim();
    };
    const logo = checkedImage(body.logoImage, 'Clinic logo');
    await tx.query(`INSERT INTO public.physician_letterhead
        (physician_id, clinic_name, clinic_address, clinic_phone, clinic_fax, clinic_email, credentials, logo_image)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (physician_id) DO UPDATE SET clinic_name=EXCLUDED.clinic_name, clinic_address=EXCLUDED.clinic_address,
         clinic_phone=EXCLUDED.clinic_phone, clinic_fax=EXCLUDED.clinic_fax, clinic_email=EXCLUDED.clinic_email,
         credentials=EXCLUDED.credentials, logo_image=EXCLUDED.logo_image, updated_at=now()`,
    [actor.userId, text(body.clinicName, 200), text(body.clinicAddress, 500), text(body.clinicPhone, 20), text(body.clinicFax, 20),
      text(body.clinicEmail, 200), text(body.credentials, 200), logo]);
    return { presentation: await readPresentation(tx, actor.userId) };
  });
}

async function pdfAction(actor: Actor, action: string, body: Record<string, unknown>) {
  if (!uuid(body.patientId) || !uuid(body.id)) throw new InstructionError(400, 'Invalid letter reference');
  return withActor(actor, async tx => {
    const owned = (await tx.query('SELECT id FROM public.patients WHERE id=$1 AND physician_id=$2', [body.patientId, actor.userId])).rows[0];
    if (!owned) throw new InstructionError(404, 'Chart not found');
    if (action === 'preview-pdf') {
      const draft = (await tx.query('SELECT * FROM public.chart_letter_drafts WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND state=$4',
        [body.id, body.patientId, actor.userId, 'active'])).rows[0];
      if (!draft) throw new InstructionError(404, 'Draft not found');
      const ids = Array.isArray(draft.attachment_ids) ? draft.attachment_ids as string[] : [];
      if (ids.length && draft.kind !== 'work_note') {
        const docs = (await tx.query<{ id: string; file_name: string }>(
          'SELECT id, file_name FROM public.patient_documents WHERE physician_id=$1 AND patient_id=$2 AND id = ANY($3::uuid[])',
          [actor.userId, body.patientId, ids])).rows;
        const names = new Map(docs.map(row => [row.id, row.file_name]));
        if (docs.length !== ids.length) throw new InstructionError(400, 'A selected document is not on this chart');
        draft.attachment_manifest = ids.map(id => ({ fileName: names.get(id) }));
      }
      const presentation = await readPresentation(tx, actor.userId);
      const signature = draft.apply_signature
        ? (await tx.query<{ image: string }>('SELECT image FROM public.physician_signature_images WHERE physician_id=$1', [actor.userId])).rows[0]?.image ?? null
        : null;
      const bytes = await render(draft, presentation, true, signature);
      await tx.query(`INSERT INTO public.audit_logs (physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
        VALUES($1,$1,'view','chart_letter_drafts',$2,$3,$4::jsonb)`, [actor.userId, draft.id, body.patientId, JSON.stringify({ format: 'pdf', draft: true })]);
      return { pdfBase64: bytes.toString('base64'), fileName: draftFileName(draft), draft: true };
    }
    const letter = (await tx.query('SELECT * FROM public.chart_letters WHERE id=$1 AND patient_id=$2 AND physician_id=$3',
      [body.id, body.patientId, actor.userId])).rows[0];
    if (!letter) throw new InstructionError(404, 'Saved letter not found');
    const bytes = await render(letter, letter.presentation as LetterPresentation, false, letter.signature_applied ? letter.signature_image : null);
    await tx.query(`INSERT INTO public.audit_logs (physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
      VALUES($1,$1,'export','patients',$2,$2,$3::jsonb)`,
    [actor.userId, body.patientId, JSON.stringify({ document: letter.kind, method: 'pdf', snapshot_id: letter.id })]);
    return { pdfBase64: bytes.toString('base64'), fileName: letter.file_name.replace(/\.txt$/, '.pdf'), draft: false };
  });
}

async function render(row: Record<string, unknown>, presentation: LetterPresentation, draft: boolean, signature: string | null): Promise<Buffer> {
  const fields = (row.fields ?? {}) as Record<string, unknown>;
  const manifest = Array.isArray(row.attachment_manifest) ? row.attachment_manifest as Array<{ fileName?: string }> : [];
  const attachmentIds = Array.isArray(row.attachment_ids) ? row.attachment_ids as string[] : [];
  const names = manifest.length ? manifest.map(item => ({ fileName: String(item.fileName ?? 'document') }))
    : attachmentIds.map((_id, index) => ({ fileName: `Document ${index + 1}` }));
  const includeDob = fields.includeDob === true && typeof fields.dateOfBirth === 'string';
  const png = signature ? Buffer.from(signature.replace(/^data:image\/[a-z+]+;base64,/i, ''), 'base64') : null;
  return composeLetterPdf({
    kind: row.kind as 'referral_letter',
    title: String(row.title || 'Document'),
    text: String(row.text ?? ''),
    patientName: String(row.patient_name ?? fields.patientName ?? ''),
    patientDateOfBirth: includeDob ? String(fields.dateOfBirth) : null,
    recipient: String(row.recipient ?? ''),
    documentLanguage: String(row.document_language ?? 'en'),
    createdAt: row.created_at ? new Date(String(row.created_at)) : new Date(),
    draft,
    presentation,
    attachments: row.kind === 'work_note' ? [] : names,
    signaturePng: png,
    signatureApplied: Boolean(row.signature_applied ?? row.apply_signature) && Boolean(png?.length),
  });
}

function draftFileName(draft: { file_name?: string }): string {
  return draft.file_name && draft.file_name.endsWith('.txt') ? draft.file_name.replace(/\.txt$/, '.pdf') : 'draft.pdf';
}
