import { createHash } from 'node:crypto';
import { config } from '../config.js';
import { withActor, type Actor, type Executor } from '../db.js';
import { InstructionError, uuid } from '../instructions/shared.js';
import { draftSaveInput } from './validation.js';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');

function dateOrNull(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new InstructionError(400, 'Invalid date filter');
  return value;
}

function draftHash(value: ReturnType<typeof draftSaveInput.parse>): string {
  return sha(JSON.stringify([
    value.kind, value.title ?? '', value.text ?? '', value.fileName ?? '', value.documentLanguage ?? 'en',
    value.recipient ?? '', value.contactId ?? null, value.contactSnapshot ?? {}, value.templateId ?? null,
    value.templateVersion ?? null, value.templateName ?? '', value.sourceNoteId ?? null, value.fields ?? {},
    value.attachmentIds ?? [], value.derivedFromLetterId ?? null, Boolean(value.applySignature),
  ]));
}

interface PatientRow {
  first_name: string; last_name: string; archived_at: Date | null; date_of_birth: Date | string | null;
  allergies: string[] | null; current_medications: string[] | null; medical_history: string[] | null;
}

function chartFingerprint(row: PatientRow): string {
  const dob = row.date_of_birth instanceof Date ? row.date_of_birth.toISOString().slice(0, 10) : row.date_of_birth;
  return sha(JSON.stringify([row.first_name, row.last_name, dob, row.allergies ?? [], row.current_medications ?? [], row.medical_history ?? []]));
}

async function loadPatient(tx: Executor, actor: Actor, patientId: string): Promise<PatientRow> {
  const row = (await tx.query<PatientRow>(
    `SELECT first_name,last_name,archived_at,date_of_birth,allergies,current_medications,medical_history
       FROM public.patients WHERE id=$1 AND physician_id=$2 FOR SHARE`,
    [patientId, actor.userId])).rows[0];
  if (!row) throw new InstructionError(404, 'Chart not found');
  return row;
}

export async function letterDraftAction(actor: Actor, action: string, body: Record<string, unknown>) {
  if (action === 'draft-today') {
    return withActor(actor, async tx => {
      const rows = (await tx.query(
        `SELECT d.id, d.patient_id, d.kind, d.title, d.recipient, d.updated_at,
                p.last_name, p.first_name,
                (d.updated_at AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date AS updated_today,
                d.source_note_id IS NOT NULL AS from_signed_note,
                CASE WHEN d.kind = 'work_note' AND d.fields->'form'->>'purpose' IN ('work', 'school', 'other')
                     THEN d.fields->'form'->>'purpose' END AS purpose
           FROM public.chart_letter_drafts d
           JOIN public.patients p ON p.id = d.patient_id AND p.physician_id = d.physician_id
          WHERE d.physician_id = $1 AND d.state = 'active' AND btrim(d.text) <> ''
          ORDER BY d.updated_at DESC, d.id DESC
          LIMIT 51`,
        [actor.userId, config.CLINIC_TIME_ZONE])).rows;
      const page = rows.slice(0, 50);
      return {
        more: rows.length > 50,
        items: page.map(row => ({
          id: row.id,
          patient_id: row.patient_id,
          patient_name: `${row.last_name}, ${row.first_name}`,
          kind: row.kind,
          title: row.title,
          recipient: row.recipient,
          updated_at: row.updated_at,
          updated_today: row.updated_today,
          purpose: row.purpose,
          from_signed_note: row.from_signed_note === true,
        })),
      };
    });
  }
  if (!uuid(body.patientId)) throw new InstructionError(400, 'Invalid chart reference');
  if (action === 'draft-for-note') return lettersForNote(actor, body);
  if (action === 'draft-list') {
    if (body.kind === 'completed_form') {
      return withActor(actor, async tx => {
        await loadPatient(tx, actor, String(body.patientId));
        return { items: [] };
      });
    }
    if (body.kind != null && body.kind !== 'referral_letter' && body.kind !== 'work_note') throw new InstructionError(400, 'Invalid draft');
    const from = dateOrNull(body.from);
    const to = dateOrNull(body.to);
    const q = typeof body.q === 'string' && body.q.trim()
      ? `%${body.q.trim().replace(/[\\%_]/g, (char) => `\\${char}`)}%`
      : null;
    return withActor(actor, async tx => {
      await loadPatient(tx, actor, String(body.patientId));
      const rows = (await tx.query(
        `SELECT d.id,d.kind,d.title,d.recipient,d.document_language,d.version,d.updated_at,d.created_at,d.saved_letter_id,d.derived_from_letter_id,
                d.source_note_id,
                src.created_at AS source_note_created_at,
                CASE WHEN d.kind = 'work_note' AND d.fields->'form'->>'seenOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                     THEN d.fields->'form'->>'seenOn' END AS seen_on,
                CASE WHEN d.kind = 'work_note' AND d.fields->'form'->>'excuse' = 'true'
                  AND d.fields->'form'->>'excusedFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  AND d.fields->'form'->>'excusedTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  AND d.fields->'form'->>'excusedFrom' <= d.fields->'form'->>'excusedTo'
                  THEN d.fields->'form'->>'excusedFrom' END AS excused_from,
                CASE WHEN d.kind = 'work_note' AND d.fields->'form'->>'excuse' = 'true'
                  AND d.fields->'form'->>'excusedFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  AND d.fields->'form'->>'excusedTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  AND d.fields->'form'->>'excusedFrom' <= d.fields->'form'->>'excusedTo'
                  THEN d.fields->'form'->>'excusedTo' END AS excused_to,
                CASE WHEN d.kind = 'work_note' AND d.fields->'form'->>'excuse' = 'true'
                  AND d.fields->'form'->>'excusedFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  AND d.fields->'form'->>'excusedTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  AND d.fields->'form'->>'excusedFrom' <= d.fields->'form'->>'excusedTo'
                  AND d.fields->'form'->>'returnOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  AND d.fields->'form'->>'returnOn' > d.fields->'form'->>'excusedTo'
                  THEN d.fields->'form'->>'returnOn' END AS return_on,
                CASE WHEN d.kind = 'work_note' AND d.fields->'form'->>'purpose' IN ('work', 'school', 'other')
                  THEN d.fields->'form'->>'purpose' END AS purpose
           FROM public.chart_letter_drafts d
           LEFT JOIN public.patient_notes src
             ON src.id = d.source_note_id AND src.patient_id = d.patient_id AND src.physician_id = d.physician_id
          WHERE d.physician_id=$1 AND d.patient_id=$2 AND d.state='active' AND ($3::text IS NULL OR d.kind=$3)
            AND (
              ($4::date IS NULL AND $5::date IS NULL)
              OR (
                ($4::date IS NULL OR (d.updated_at AT TIME ZONE $6)::date >= $4::date)
                AND ($5::date IS NULL OR (d.updated_at AT TIME ZONE $6)::date <= $5::date)
              )
              OR (
                d.kind = 'work_note'
                AND d.fields->'form'->>'seenOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                AND ($4::date IS NULL OR d.fields->'form'->>'seenOn' >= to_char($4::date, 'YYYY-MM-DD'))
                AND ($5::date IS NULL OR d.fields->'form'->>'seenOn' <= to_char($5::date, 'YYYY-MM-DD'))
              )
              OR (
                d.kind = 'work_note'
                AND d.fields->'form'->>'excuse' = 'true'
                AND d.fields->'form'->>'excusedFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                AND d.fields->'form'->>'excusedTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                AND d.fields->'form'->>'excusedFrom' <= d.fields->'form'->>'excusedTo'
                AND ($4::date IS NULL OR d.fields->'form'->>'excusedTo' >= to_char($4::date, 'YYYY-MM-DD'))
                AND ($5::date IS NULL OR d.fields->'form'->>'excusedFrom' <= to_char($5::date, 'YYYY-MM-DD'))
              )
              OR (
                d.kind = 'work_note'
                AND d.fields->'form'->>'excuse' = 'true'
                AND d.fields->'form'->>'excusedFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                AND d.fields->'form'->>'excusedTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                AND d.fields->'form'->>'excusedFrom' <= d.fields->'form'->>'excusedTo'
                AND d.fields->'form'->>'returnOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                AND d.fields->'form'->>'returnOn' > d.fields->'form'->>'excusedTo'
                AND ($4::date IS NULL OR d.fields->'form'->>'returnOn' >= to_char($4::date, 'YYYY-MM-DD'))
                AND ($5::date IS NULL OR d.fields->'form'->>'returnOn' <= to_char($5::date, 'YYYY-MM-DD'))
              )
            )
            AND ($7::text IS NULL OR d.title ILIKE $7 OR d.recipient ILIKE $7)
          ORDER BY d.updated_at DESC, d.id DESC LIMIT 50`,
        [actor.userId, body.patientId, body.kind ?? null, from, to, config.CLINIC_TIME_ZONE, q])).rows;
      return { items: rows };
    });
  }
  if (action === 'draft-load') {
    if (!uuid(body.id)) throw new InstructionError(400, 'Invalid draft reference');
    return withActor(actor, async tx => {
      const patient = await loadPatient(tx, actor, String(body.patientId));
      const draft = (await tx.query('SELECT * FROM public.chart_letter_drafts WHERE id=$1 AND patient_id=$2 AND physician_id=$3',
        [body.id, body.patientId, actor.userId])).rows[0];
      if (!draft || draft.state !== 'active') throw new InstructionError(404, 'Draft not found');
      let source: 'unchanged' | 'changed' | 'missing' = 'unchanged';
      if (draft.source_note_id) {
        const note = (await tx.query<{ notes: string | null; updated_at: Date }>(
          'SELECT notes, updated_at FROM public.patient_notes WHERE id=$1 AND patient_id=$2 AND physician_id=$3',
          [draft.source_note_id, body.patientId, actor.userId])).rows[0];
        if (!note) source = 'missing';
        else if (sha(`${note.notes ?? ''}|${note.updated_at.toISOString()}`) !== draft.source_fingerprint) source = 'changed';
      }
      let contactChanged = false;
      if (draft.contact_id) {
        const contact = (await tx.query<{ updated_at: Date; status: string }>(
          'SELECT updated_at, status FROM public.referral_contacts WHERE id=$1 AND physician_id=$2',
          [draft.contact_id, actor.userId])).rows[0];
        contactChanged = !contact || contact.status === 'archived' || (draft.contact_updated_at && contact.updated_at > draft.contact_updated_at);
      }
      await tx.query(`INSERT INTO public.audit_logs (physician_id,actor_id,action,table_name,record_id,patient_id)
        VALUES($1,$1,'view','chart_letter_drafts',$2,$3)`, [actor.userId, draft.id, body.patientId]);
      return {
        draft,
        warnings: { source, chartChanged: chartFingerprint(patient) !== draft.chart_fingerprint, contactChanged, archived: Boolean(patient.archived_at) },
      };
    });
  }
  if (action !== 'draft-save' && action !== 'draft-discard') throw new InstructionError(400, 'Unknown letter action');
  const parsed = action === 'draft-save' ? draftSaveInput.safeParse(body) : null;
  if (action === 'draft-save' && !parsed!.success) throw new InstructionError(400, 'Invalid draft');
  if (action === 'draft-discard' && (!uuid(body.id) || !Number.isSafeInteger(body.expectedVersion) || !uuid(body.mutationId))) {
    throw new InstructionError(400, 'A draft version and mutation key are required');
  }
  const value = parsed?.success ? parsed.data : null;
  if (value && JSON.stringify(value.fields ?? {}).length > 40000) throw new InstructionError(400, 'Invalid draft');
  if (value && JSON.stringify(value.contactSnapshot ?? {}).length > 8000) throw new InstructionError(400, 'Invalid draft');
  const payloadHash = value ? draftHash(value) : sha(JSON.stringify(['discard', body.id]));
  return withActor(actor, async tx => {
    const patient = await loadPatient(tx, actor, String(body.patientId));
    const id = value?.id ?? body.id;
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`letter-draft:${id}`]);
    const prior = (await tx.query('SELECT * FROM public.chart_letter_drafts WHERE id=$1 AND physician_id=$2 FOR UPDATE',
      [id, actor.userId])).rows[0];
    if (prior && prior.patient_id !== body.patientId) throw new InstructionError(404, 'Draft not found');
    if (prior && prior.mutation_id === (value?.mutationId ?? body.mutationId)) {
      if (prior.payload_hash !== payloadHash) throw new InstructionError(409, 'Mutation key was reused for different contents');
      return { draft: prior, warnings: { source: 'unchanged', chartChanged: false, contactChanged: false, archived: Boolean(patient.archived_at) } };
    }
    if ((prior?.version ?? 0) !== (value?.expectedVersion ?? body.expectedVersion)) {
      throw new InstructionError(409, 'Draft changed in another tab. Reload the saved draft before editing.');
    }
    if (patient.archived_at && action === 'draft-save') throw new InstructionError(409, 'Reactivate the chart before saving a draft');
    if (!prior && action === 'draft-discard') return { draft: null, warnings: { source: 'unchanged', chartChanged: false, contactChanged: false, archived: Boolean(patient.archived_at) } };
    let sourceFingerprint = '';
    if (value?.sourceNoteId) {
      const note = (await tx.query<{ notes: string | null; updated_at: Date }>(
        'SELECT notes, updated_at FROM public.patient_notes WHERE id=$1 AND patient_id=$2 AND physician_id=$3',
        [value.sourceNoteId, value.patientId, actor.userId])).rows[0];
      if (!note) throw new InstructionError(404, 'The source note is not on this chart');
      sourceFingerprint = sha(`${note.notes ?? ''}|${note.updated_at.toISOString()}`);
    }
    let contactUpdated: Date | null = null;
    if (value?.contactId) {
      const contact = (await tx.query<{ updated_at: Date; status: string }>(
        'SELECT updated_at, status FROM public.referral_contacts WHERE id=$1 AND physician_id=$2',
        [value.contactId, actor.userId])).rows[0];
      if (!contact) throw new InstructionError(404, 'Recipient not found');
      if (contact.status === 'archived' && value.allowArchivedContact !== true) throw new InstructionError(409, 'That recipient is archived');
      contactUpdated = contact.updated_at;
    }
    if (value?.derivedFromLetterId) {
      const letter = (await tx.query('SELECT id FROM public.chart_letters WHERE id=$1 AND patient_id=$2 AND physician_id=$3',
        [value.derivedFromLetterId, value.patientId, actor.userId])).rows[0];
      if (!letter) throw new InstructionError(404, 'Saved letter not found');
    }
    const chart = chartFingerprint(patient);
    if (prior) {
      const row = (await tx.query(`UPDATE public.chart_letter_drafts SET
          state=$3, version=version+1, mutation_id=$4, payload_hash=$5, title=$6, text=$7, file_name=$8,
          document_language=$9, recipient=$10, contact_id=$11, contact_snapshot=$12::jsonb, contact_updated_at=$13,
          template_id=$14, template_version=$15, template_name=$16, source_note_id=$17, source_fingerprint=$18,
          chart_fingerprint=$19, fields=$20::jsonb, attachment_ids=$21::uuid[], derived_from_letter_id=$22,
          apply_signature=$23, updated_at=now()
        WHERE id=$1 AND physician_id=$2 RETURNING *`, [
        prior.id, actor.userId, action === 'draft-discard' ? 'discarded' : 'active', value?.mutationId ?? body.mutationId, payloadHash,
        action === 'draft-discard' ? '' : (value!.title ?? ''),
        action === 'draft-discard' ? '' : (value!.text ?? ''),
        action === 'draft-discard' ? '' : (value!.fileName ?? ''),
        value?.documentLanguage ?? prior.document_language,
        action === 'draft-discard' ? '' : (value!.recipient ?? ''),
        action === 'draft-discard' ? null : (value!.contactId ?? null),
        JSON.stringify(action === 'draft-discard' ? {} : (value!.contactSnapshot ?? {})),
        contactUpdated, value?.templateId ?? null, value?.templateVersion ?? null, value?.templateName ?? '',
        value?.sourceNoteId ?? null, sourceFingerprint, chart,
        JSON.stringify(action === 'draft-discard' ? {} : (value!.fields ?? {})),
        action === 'draft-discard' ? [] : (value!.attachmentIds ?? []),
        value?.derivedFromLetterId ?? null, Boolean(value?.applySignature),
      ])).rows[0];
      return { draft: row, warnings: { source: 'unchanged', chartChanged: false, contactChanged: false, archived: false } };
    }
    const row = (await tx.query(`INSERT INTO public.chart_letter_drafts
        (id,physician_id,patient_id,kind,mutation_id,payload_hash,title,text,file_name,document_language,recipient,
         contact_id,contact_snapshot,contact_updated_at,template_id,template_version,template_name,source_note_id,
         source_fingerprint,chart_fingerprint,fields,attachment_ids,derived_from_letter_id,apply_signature)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,$20,$21::jsonb,$22::uuid[],$23,$24)
       RETURNING *`, [
      value!.id, actor.userId, value!.patientId, value!.kind, value!.mutationId, payloadHash,
      value!.title ?? '', value!.text ?? '', value!.fileName ?? '', value!.documentLanguage ?? 'en', value!.recipient ?? '',
      value!.contactId ?? null, JSON.stringify(value!.contactSnapshot ?? {}), contactUpdated, value!.templateId ?? null,
      value!.templateVersion ?? null, value!.templateName ?? '', value!.sourceNoteId ?? null, sourceFingerprint, chart,
      JSON.stringify(value!.fields ?? {}), value!.attachmentIds ?? [], value!.derivedFromLetterId ?? null, Boolean(value!.applySignature),
    ])).rows[0];
    return { draft: row, warnings: { source: 'unchanged', chartChanged: false, contactChanged: false, archived: false } };
  });
}

/**
 * Drafts and saved copies that name this note. The letter body, the note, and
 * the referral reason stay out of the list. Opening a row is a later request.
 */
async function lettersForNote(actor: Actor, body: Record<string, unknown>) {
  if (!uuid(body.noteId)) throw new InstructionError(400, 'Invalid note reference');
  return withActor(actor, async tx => {
    await loadPatient(tx, actor, String(body.patientId));
    const note = (await tx.query(
      'SELECT id FROM public.patient_notes WHERE id=$1 AND patient_id=$2 AND physician_id=$3',
      [body.noteId, body.patientId, actor.userId])).rows[0];
    if (!note) throw new InstructionError(404, 'The source note is not on this chart');
    const drafts = (await tx.query(
      `SELECT d.id, d.kind, d.title, d.recipient, d.updated_at,
              CASE WHEN d.kind = 'work_note' AND d.fields->'form'->>'seenOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                   THEN d.fields->'form'->>'seenOn' END AS seen_on,
              CASE WHEN d.kind = 'work_note' AND d.fields->'form'->>'excuse' = 'true'
                AND d.fields->'form'->>'excusedFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                AND d.fields->'form'->>'excusedTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                AND d.fields->'form'->>'excusedFrom' <= d.fields->'form'->>'excusedTo'
                THEN d.fields->'form'->>'excusedFrom' END AS excused_from,
              CASE WHEN d.kind = 'work_note' AND d.fields->'form'->>'excuse' = 'true'
                AND d.fields->'form'->>'excusedFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                AND d.fields->'form'->>'excusedTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                AND d.fields->'form'->>'excusedFrom' <= d.fields->'form'->>'excusedTo'
                THEN d.fields->'form'->>'excusedTo' END AS excused_to,
              CASE WHEN d.kind = 'work_note' AND d.fields->'form'->>'excuse' = 'true'
                AND d.fields->'form'->>'excusedFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                AND d.fields->'form'->>'excusedTo' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                AND d.fields->'form'->>'excusedFrom' <= d.fields->'form'->>'excusedTo'
                AND d.fields->'form'->>'returnOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                AND d.fields->'form'->>'returnOn' > d.fields->'form'->>'excusedTo'
                THEN d.fields->'form'->>'returnOn' END AS return_on,
              CASE WHEN d.kind = 'work_note' AND d.fields->'form'->>'purpose' IN ('work', 'school', 'other')
                THEN d.fields->'form'->>'purpose' END AS purpose
         FROM public.chart_letter_drafts d
        WHERE d.physician_id=$1 AND d.patient_id=$2 AND d.source_note_id=$3
          AND d.state='active' AND btrim(d.text) <> ''
          AND d.kind IN ('referral_letter', 'work_note')
        ORDER BY d.updated_at DESC, d.id DESC
        LIMIT 51`,
      [actor.userId, body.patientId, body.noteId])).rows;
    const saved = (await tx.query(
      `SELECT l.id, l.kind, l.title, l.created_at, l.recipient,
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
              r.id AS referral_id, r.sent_at AS referral_sent_at,
              r.report_received_at AS referral_report_received_at,
              r.acknowledged_at AS referral_acknowledged_at,
              r.provider_confirmed_at AS referral_provider_confirmed_at,
              r.recipient_confirmed_at AS referral_recipient_confirmed_at
         FROM public.chart_letters l
         LEFT JOIN LATERAL (
           SELECT id, sent_at, report_received_at, acknowledged_at, provider_confirmed_at, recipient_confirmed_at
             FROM public.referrals
            WHERE chart_letter_id=l.id AND physician_id=$1 AND patient_id=$2
            ORDER BY created_at DESC LIMIT 1
         ) r ON true
        WHERE l.physician_id=$1 AND l.patient_id=$2 AND l.source_note_id=$3
          AND l.kind IN ('referral_letter', 'work_note')
        ORDER BY l.created_at DESC, l.id DESC
        LIMIT 51`,
      [actor.userId, body.patientId, body.noteId])).rows;
    const page = <T extends { id: string }>(rows: T[]) => rows.slice(0, 50).map(row => {
      const copy = { ...row };
      delete (copy as { text?: unknown }).text;
      delete (copy as { fields?: unknown }).fields;
      delete (copy as { notes?: unknown }).notes;
      return copy;
    });
    return {
      drafts: page(drafts),
      saved: page(saved),
      moreDrafts: drafts.length > 50,
      moreSaved: saved.length > 50,
    };
  });
}
