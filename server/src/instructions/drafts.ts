import { createHash, randomUUID } from 'node:crypto';
import { withActor, type Actor } from '../db.js';
import { SUPPORTED_LANGUAGE_CODES } from '../ai/language.js';
import { InstructionError, uuid, requireInstructionChart, lockDraftScope } from './shared.js';

export interface InstructionDraft {
  id: string; patient_id: string; note_id: string | null; source_text: string; language: string;
  version: number; state: 'active' | 'submitted' | 'discarded'; request_key: string;
  mutation_id: string; payload_hash: string; submitted_instruction_id: string | null;
}

export async function instructionDraft(actor: Actor, action: string, body: Record<string, unknown>): Promise<InstructionDraft | null> {
  const { patientId, noteId } = body;
  if (!uuid(patientId) || (noteId != null && !uuid(noteId))) throw new InstructionError(400, 'Invalid chart reference');
  if (!['draft-load', 'draft-save', 'draft-discard'].includes(action)) throw new InstructionError(400, 'Unknown draft action');
  if (action !== 'draft-load' && (!Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 0 || !uuid(body.mutationId))) throw new InstructionError(400, 'A draft version and mutation key are required');
  const source = action === 'draft-discard' ? '' : body.sourceText;
  const language = body.targetLanguage;
  if (action === 'draft-save' && (typeof source !== 'string' || source.length > 30000 || typeof language !== 'string' || !SUPPORTED_LANGUAGE_CODES.has(language))) throw new InstructionError(400, 'Invalid draft text or language');
  const payloadHash = createHash('sha256').update(JSON.stringify([action, source, language])).digest('hex');
  return withActor(actor, async tx => {
    await requireInstructionChart(tx, actor, patientId, noteId);
    await lockDraftScope(tx, actor, patientId, noteId as string | null);
    const prior = (await tx.query<InstructionDraft>(`SELECT * FROM public.patient_instruction_drafts
      WHERE physician_id=$1 AND patient_id=$2 AND note_id IS NOT DISTINCT FROM $3::uuid FOR UPDATE`, [actor.userId, patientId, noteId ?? null])).rows[0];
    if (action === 'draft-load') return prior ?? null;
    if (prior && prior.mutation_id === body.mutationId) {
      if (prior.payload_hash !== payloadHash) throw new InstructionError(409, 'Mutation key was reused for different text');
      return prior;
    }
    if ((prior?.version ?? 0) !== body.expectedVersion) throw new InstructionError(409, 'Draft changed in another tab. Reload the saved draft before editing.');
    const state = action === 'draft-discard' ? 'discarded' : 'active';
    if (!prior && action === 'draft-discard') return null;
    if (prior) {
      return (await tx.query<InstructionDraft>(`UPDATE public.patient_instruction_drafts SET source_text=$3,language=$4,state=$5,
        version=version+1,request_key=$6,mutation_id=$7,payload_hash=$8,submitted_instruction_id=NULL,updated_at=now()
        WHERE id=$1 AND physician_id=$2 RETURNING *`, [prior.id, actor.userId, source, action === 'draft-discard' ? prior.language : language, state,
        prior.state === 'active' && prior.source_text === source && prior.language === language ? prior.request_key : randomUUID(), body.mutationId, payloadHash])).rows[0]!;
    }
    return (await tx.query<InstructionDraft>(`INSERT INTO public.patient_instruction_drafts
      (patient_id,note_id,physician_id,source_text,language,mutation_id,payload_hash)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [patientId, noteId ?? null, actor.userId, source, language, body.mutationId, payloadHash])).rows[0]!;
  });
}
