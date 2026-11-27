import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { digest, id, parse, WorkflowError } from './shared.js';
import {lockVisitDocuments,currentPaperworkHash} from './paperwork-bundles.js';
import {
  checkVisitDocumentGrounding,
  VISIT_DOCUMENT_KINDS,
  type VisitDocumentGrounding,
  type VisitDocumentKind,
} from './visit-documents-grounding.js';

export { checkVisitDocumentGrounding, VISIT_DOCUMENT_KINDS, type VisitDocumentGrounding, type VisitDocumentKind };

const listInput = z.object({ noteId: id }).strict();
const saveInput = z.object({
  id,
  noteId: id,
  patientId: id,
  kind: z.enum(VISIT_DOCUMENT_KINDS),
  title: z.string().trim().min(1).max(160),
  requestPrompt: z.string().trim().min(1).max(600),
  content: z.string().max(100_000),
  language: z.string().regex(/^[a-z]{2,3}$/).nullable().optional(),
  expectedVersion: z.number().int().min(0),
  reviewedSourceHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  mutationId: id,
}).strict();
const deleteInput = z.object({
  id,
  noteId: id,
  expectedVersion: z.number().int().positive(),
  mutationId: id,
}).strict();
const groundInput = z.object({
  noteId: id,
  content: z.string().max(100_000),
}).strict();

interface DraftRow {
  bundle_kind: string|null;
  bundle_source_hash: string|null;
  id: string;
  note_id: string;
  patient_id: string;
  kind: VisitDocumentKind;
  title: string;
  request_prompt: string;
  content: string;
  language: string | null;
  version: number;
  mutation_id: string;
  request_hash: string;
  created_at: string;
  updated_at: string;
}

export async function visitDocumentAction(actor: Actor, action: string, raw: unknown): Promise<unknown> {
  if (action === 'list') {
    const body = parse(listInput, raw);
    return withActor(actor, async (tx) => {
      const note = (await tx.query<{ id: string; notes: string | null; transcript: string | null }>(
        'SELECT id, notes, transcript FROM public.patient_notes WHERE id = $1 AND physician_id = $2',
        [body.noteId, actor.userId],
      )).rows[0];
      if (!note) throw new WorkflowError(404, 'Visit note not found.');
      const rows = (await tx.query<DraftRow>(
        `SELECT id, note_id, patient_id, kind, title, request_prompt, content, language, version, mutation_id, request_hash, created_at, updated_at,bundle_kind,bundle_source_hash
           FROM private.visit_document_drafts
          WHERE physician_id = $1 AND note_id = $2
          ORDER BY updated_at DESC, id ASC
          LIMIT 30`,
        [actor.userId, body.noteId],
      )).rows;
      return {
        items: rows.map((row) => ({
          id: row.id,
          noteId: row.note_id,
          patientId: row.patient_id,
          kind: row.kind,
          fromBundle:!!row.bundle_kind,
          title: row.title,
          requestPrompt: row.request_prompt,
          content: row.content,
          language: row.language,
          version: row.version,
          updatedAt: row.updated_at,
          grounding: checkVisitDocumentGrounding(row.content, note.notes ?? '', note.transcript),
        })),
      };
    });
  }

  if (action === 'ground-check') {
    const body = parse(groundInput, raw);
    return withActor(actor, async (tx) => {
      const note = (await tx.query<{ notes: string | null; transcript: string | null }>(
        'SELECT notes, transcript FROM public.patient_notes WHERE id = $1 AND physician_id = $2',
        [body.noteId, actor.userId],
      )).rows[0];
      if (!note) throw new WorkflowError(404, 'Visit note not found.');
      return { grounding: checkVisitDocumentGrounding(body.content, note.notes ?? '', note.transcript) };
    });
  }

  if (action === 'save') {
    const body = parse(saveInput, raw);
    const hash = digest({
      id: body.id,
      noteId: body.noteId,
      patientId: body.patientId,
      kind: body.kind,
      title: body.title,
      requestPrompt: body.requestPrompt,
      content: body.content,
      language: body.language ?? null,
      reviewedSourceHash: body.reviewedSourceHash,
    });
    return withActor(actor, async (tx) => {
      const note = (await tx.query<{ id: string; patient_id: string | null; notes: string | null; transcript: string | null }>(
        'SELECT id, patient_id, notes, transcript FROM public.patient_notes WHERE id = $1 AND physician_id = $2',
        [body.noteId, actor.userId],
      )).rows[0];
      if (!note || note.patient_id !== body.patientId) {
        throw new WorkflowError(404, 'Visit note not found for this patient.');
      }
      await lockVisitDocuments(tx,actor,body.noteId);
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`visit-doc:${actor.userId}:${body.id}`]);
      const prior = (await tx.query<DraftRow>(
        'SELECT * FROM private.visit_document_drafts WHERE id = $1 AND physician_id = $2 FOR UPDATE',
        [body.id, actor.userId],
      )).rows[0];

      if(prior?.bundle_kind){
        if(body.kind!==prior.bundle_kind)throw new WorkflowError(409,'Start a new document to use a different audience.');
        const current=await currentPaperworkHash(tx,actor,body);
        if((body.reviewedSourceHash??prior.bundle_source_hash)!==current)
          throw new WorkflowError(409,'Review the current signed note and addenda before updating this bundle draft.');
      }
      if (prior?.mutation_id === body.mutationId) {
        if (prior.request_hash !== hash) throw new WorkflowError(409, 'Retry contents changed for this document draft.');
        return {
          item: {
            id: prior.id, noteId: prior.note_id, patientId: prior.patient_id, kind: prior.kind,
            title: prior.title, requestPrompt: prior.request_prompt, content: prior.content,
            language: prior.language, version: prior.version, updatedAt: prior.updated_at,fromBundle:!!prior.bundle_kind,
            grounding: checkVisitDocumentGrounding(prior.content, note.notes ?? '', note.transcript),
          },
        };
      }

      if ((prior?.version ?? 0) !== body.expectedVersion) {
        throw new WorkflowError(409, 'This visit document changed in another tab. Reload before saving.');
      }
      if (prior && prior.note_id !== body.noteId) {
        throw new WorkflowError(409, 'This draft belongs to a different visit note.');
      }

      let saved: DraftRow;
      if (!prior) {
        saved = (await tx.query<DraftRow>(
          `INSERT INTO private.visit_document_drafts
             (id, physician_id, patient_id, note_id, kind, title, request_prompt, content, language, mutation_id, request_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING *`,
          [body.id, actor.userId, body.patientId, body.noteId, body.kind, body.title, body.requestPrompt, body.content, body.language ?? null, body.mutationId, hash],
        )).rows[0]!;
      } else {
        saved = (await tx.query<DraftRow>(
          `UPDATE private.visit_document_drafts
              SET kind = $3, title = $4, request_prompt = $5, content = $6, language = $7,
                  bundle_source_hash=CASE WHEN bundle_kind IS NOT NULL THEN coalesce($10,bundle_source_hash) ELSE NULL END,
                  version = version + 1, mutation_id = $8, request_hash = $9, updated_at = now()
            WHERE id = $1 AND physician_id = $2
            RETURNING *`,
          [body.id, actor.userId, body.kind, body.title, body.requestPrompt, body.content, body.language ?? null, body.mutationId, hash,body.reviewedSourceHash??null],
        )).rows[0]!;
      }

      await tx.query(
        `INSERT INTO public.audit_logs (physician_id, actor_id, action, table_name, record_id, new_values)
         VALUES ($1, $1, $2, 'visit_document_drafts', $3, $4::jsonb)`,
        [actor.userId, prior ? 'update' : 'insert', saved.id, JSON.stringify({ note_id: body.noteId, kind: body.kind, version: saved.version })],
      );

      return {
        item: {
          id: saved.id, noteId: saved.note_id, patientId: saved.patient_id, kind: saved.kind,
          title: saved.title, requestPrompt: saved.request_prompt, content: saved.content,
          language: saved.language, version: saved.version, updatedAt: saved.updated_at,fromBundle:!!saved.bundle_kind,
          grounding: checkVisitDocumentGrounding(saved.content, note.notes ?? '', note.transcript),
        },
      };
    });
  }

  if (action === 'delete') {
    const body = parse(deleteInput, raw);
    return withActor(actor, async (tx) => {
      const prior = (await tx.query<DraftRow>(
        'SELECT * FROM private.visit_document_drafts WHERE id = $1 AND note_id = $2 AND physician_id = $3 FOR UPDATE',
        [body.id, body.noteId, actor.userId],
      )).rows[0];
      if (!prior) return { deleted: true };
      if (prior.version !== body.expectedVersion) {
        throw new WorkflowError(409, 'This visit document changed in another tab. Reload before deleting.');
      }
      await tx.query('DELETE FROM private.visit_document_drafts WHERE id = $1 AND physician_id = $2', [body.id, actor.userId]);
      await tx.query(
        `INSERT INTO public.audit_logs (physician_id, actor_id, action, table_name, record_id, new_values)
         VALUES ($1, $1, 'delete', 'visit_document_drafts', $2, $3::jsonb)`,
        [actor.userId, body.id, JSON.stringify({ note_id: body.noteId, kind: prior.kind })],
      );
      return { deleted: true };
    });
  }

  throw new WorkflowError(400, 'Unknown visit document action.');
}
