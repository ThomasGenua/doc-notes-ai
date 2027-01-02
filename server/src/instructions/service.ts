import { refuseLegacyEgress } from '../ai/legacy-egress.js';
import { createHash, randomUUID } from 'node:crypto';
import { withActor, adminPool, type Actor } from '../db.js';
import { dataBoundaryRefusal, gatewayUrl } from '../ai/boundary.js';
import { chatModel, gatewayApiKey } from '../ai/providers.js';
import { chatFetch } from '../ai/canada-chat.js';
import { patientConsentRefusal, consentKindForCurrentGateway } from '../ai/consent.js';
import { instructionTranslationPrompt, INSTRUCTION_TRANSLATION_SYSTEM, validateInstructionTranslation } from '../ai/instructionTranslation.js';
import { InstructionError, uuid, requireInstructionChart, lockDraftScope } from './shared.js';
import type { InstructionDraft } from './drafts.js';
import { accountAccess, aiAccessRefusal, aiEntryRefusal, AiAccessError } from '../billing/access.js';
import { flashModel } from '../ai/models.js';

export { InstructionError, uuid } from './shared.js';
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const boundaryFingerprint = () => hash([gatewayUrl(), consentKindForCurrentGateway()]);

export interface Instruction {
  id: string; patient_id: string; note_id: string | null; physician_id: string;
  title: string; source_text: string; translated_text: string | null; language: string;
  status: string; error: string | null; updated_at: string; released_to_patient: boolean;
  content_hash: string; reviewed_at: string | null; reviewed_by: string | null;
  job_status: 'queued' | 'running' | 'failed' | 'completed' | null; job_error: string | null;
}
const projection = `to_jsonb(i) || jsonb_build_object('content_hash', public.instruction_content_hash(i),
  'reviewed_at', (SELECT max(r.occurred_at) FROM public.patient_instruction_reviews r WHERE r.instruction_id=i.id
    AND r.physician_id=i.physician_id AND r.action='reviewed' AND r.content_hash=public.instruction_content_hash(i)),
  'reviewed_by', (SELECT r.physician_id FROM public.patient_instruction_reviews r WHERE r.instruction_id=i.id
    AND r.action='reviewed' AND r.content_hash=public.instruction_content_hash(i) LIMIT 1),
  'job_status', (SELECT j.status FROM public.instruction_translation_jobs j WHERE j.instruction_id=i.id),
  'job_error', (SELECT j.error_code FROM public.instruction_translation_jobs j WHERE j.instruction_id=i.id)) AS row`;

export async function listInstructions(actor: Actor, patientId: string, noteId?: string): Promise<Instruction[]> {
  if (!uuid(patientId) || (noteId !== undefined && !uuid(noteId))) throw new InstructionError(400, 'Invalid chart reference');
  return withActor(actor, async tx => (await tx.query<{ row: Instruction }>(`SELECT ${projection}
    FROM public.patient_instructions i JOIN public.patients p ON p.id=i.patient_id
    WHERE i.physician_id=$1 AND p.physician_id=$1 AND p.archived_at IS NULL AND i.patient_id=$2
    AND ($3::uuid IS NULL OR i.note_id=$3) ORDER BY i.created_at DESC LIMIT 100`, [actor.userId, patientId, noteId ?? null])).rows.map(row => row.row));
}

/**
 * Queuing a translation is asking for a paid model call. Refused here for an
 * account that may not make one, so it is told now, not by a job that fails.
 * The call itself is counted in the worker, where it is sent.
 */
async function requireTranslationAccess(actor: Actor): Promise<void> {
  const refusal = aiEntryRefusal(await accountAccess(actor.userId));
  if (refusal) throw new AiAccessError(refusal.body.code, refusal.body.error);
}

async function requireConsent(actor: Actor, patientId: string): Promise<void> {
  await refuseLegacyEgress(actor, 'legacy gateway');
  const refusal = dataBoundaryRefusal() ?? await patientConsentRefusal(actor, patientId);
  if (refusal) throw new InstructionError(403, refusal);
  if (!gatewayApiKey()) throw new InstructionError(503, 'Translation is not configured');
}

export async function enqueueInstruction(actor: Actor, body: Record<string, unknown>): Promise<{ id: string }> {
  const { patientId, noteId, idempotencyKey, sourceText, targetLanguage } = body;
  if (!uuid(patientId) || !uuid(idempotencyKey) || (noteId != null && !uuid(noteId))) throw new InstructionError(400, 'Invalid chart reference or request key');
  if (body.draftId !== undefined && (!uuid(body.draftId) || !Number.isSafeInteger(body.draftVersion))) throw new InstructionError(400, 'Invalid saved draft reference');
  if (body.aiConsent !== true) throw new InstructionError(403, 'Consent is required');
  const invalid = validateInstructionTranslation(body);
  if (invalid) throw new InstructionError(400, invalid);
  await requireTranslationAccess(actor);
  await requireConsent(actor, patientId);
  const requestHash = hash([patientId, noteId ?? null, sourceText, targetLanguage]);
  return withActor(actor, async tx => {
    // Serializes duplicate submissions even when neither has inserted a row yet.
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [actor.userId + ':' + idempotencyKey]);
    const prior = (await tx.query<{ instruction_id: string; request_hash: string }>('SELECT instruction_id,request_hash FROM public.instruction_translation_jobs WHERE physician_id=$1 AND idempotency_key=$2', [actor.userId, idempotencyKey])).rows[0];
    if (prior) {
      if (prior.request_hash !== requestHash) throw new InstructionError(409, 'Request key already used for different content');
      return { id: prior.instruction_id };
    }
    await requireInstructionChart(tx, actor, patientId, noteId);
    if (body.draftId !== undefined) {
      await lockDraftScope(tx, actor, patientId, noteId as string | null);
      const draft = (await tx.query<InstructionDraft>('SELECT * FROM public.patient_instruction_drafts WHERE id=$1 AND physician_id=$2 FOR UPDATE', [body.draftId, actor.userId])).rows[0];
      if (!draft || draft.patient_id !== patientId || draft.note_id !== (noteId ?? null) || draft.version !== body.draftVersion || draft.state !== 'active'
        || draft.request_key !== idempotencyKey || draft.source_text !== sourceText || draft.language !== targetLanguage) throw new InstructionError(409, 'Saved draft changed. Reload it before translation.');
    }
    const id = randomUUID();
    await tx.query(`INSERT INTO public.patient_instructions (id,patient_id,note_id,physician_id,title,source_text,language,status)
      VALUES ($1,$2,$3,$4,'Patient instructions',$5,$6,'pending_translation')`, [id, patientId, noteId ?? null, actor.userId, sourceText, targetLanguage]);
    await tx.query(`INSERT INTO public.instruction_translation_jobs (instruction_id,physician_id,idempotency_key,request_hash,boundary_fingerprint)
      VALUES ($1,$2,$3,$4,$5)`, [id, actor.userId, idempotencyKey, requestHash, boundaryFingerprint()]);
    if (body.draftId !== undefined) await tx.query(`UPDATE public.patient_instruction_drafts SET state='submitted',source_text='',version=version+1,
      submitted_instruction_id=$3,updated_at=now() WHERE id=$1 AND physician_id=$2`, [body.draftId, actor.userId, id]);
    return { id };
  });
}

export async function editInstruction(actor: Actor, body: Record<string, unknown>): Promise<{ ok: true }> {
  const { id, sourceText, translatedText, reason } = body;
  if (!uuid(id) || typeof sourceText !== 'string' || !sourceText.trim() || sourceText.length > 30000
    || typeof translatedText !== 'string' || translatedText.length > 60000 || typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new InstructionError(400, 'Provide original text, translation and a short change reason');
  return withActor(actor, async tx => {
    const row = (await tx.query<{ row: Instruction }>(`SELECT ${projection} FROM public.patient_instructions i WHERE id=$1 AND physician_id=$2 FOR UPDATE OF i`, [id, actor.userId])).rows[0]?.row;
    if (!row) throw new InstructionError(404, 'Instructions not found');
    await requireInstructionChart(tx, actor, row.patient_id, row.note_id);
    if (row.content_hash !== body.contentHash) throw new InstructionError(409, 'Instructions changed. Reload and review the current version.');
    if (row.released_to_patient) throw new InstructionError(409, 'Withdraw release before editing. Printed copies cannot be recalled.');
    if (row.job_status === 'queued' || row.job_status === 'running') throw new InstructionError(409, 'Wait for the active translation before editing');
    if (translatedText.trim() && body.translationAligned !== true) throw new InstructionError(400, 'Confirm the translation reflects the edited original');
    await tx.query("SELECT set_config('app.instruction_change_reason',$1,true)", [reason.trim()]);
    await tx.query(`UPDATE public.patient_instructions SET source_text=$3,translated_text=$4,status=$5,error=NULL,released_to_patient=false,released_at=NULL
      WHERE id=$1 AND physician_id=$2`, [id, actor.userId, sourceText, translatedText.trim() ? translatedText : null, translatedText.trim() ? 'translated' : 'pending_translation']);
    await tx.query(`UPDATE public.instruction_translation_jobs SET status=$3,attempts=0,error_code=$4,lease_token=NULL,lease_until=NULL,updated_at=now()
      WHERE instruction_id=$1 AND physician_id=$2`, [id, actor.userId, translatedText.trim() ? 'completed' : 'failed', translatedText.trim() ? null : 'content_edited']);
    return { ok: true };
  });
}

export async function instructionHistory(actor: Actor, id: unknown) {
  if (!uuid(id)) throw new InstructionError(400, 'Invalid instruction');
  return withActor(actor, async tx => {
    const row = (await tx.query<{ patient_id: string }>('SELECT patient_id FROM public.patient_instructions WHERE id=$1 AND physician_id=$2', [id, actor.userId])).rows[0];
    if (!row) throw new InstructionError(404, 'Instructions not found');
    await requireInstructionChart(tx, actor, row.patient_id);
    const rows = (await tx.query(`SELECT id,content_version,source_text,translated_text,language,change_reason,occurred_at FROM public.patient_instruction_versions
      WHERE instruction_id=$1 AND physician_id=$2 ORDER BY content_version DESC LIMIT 51`, [id, actor.userId])).rows;
    return { rows: rows.slice(0, 50), hasMore: rows.length > 50 };
  });
}

export async function instructionAction(actor: Actor, id: string, action: string, body: Record<string, unknown>): Promise<{ ok: true }> {
  if (!uuid(id)) throw new InstructionError(400, 'Invalid instruction');
  return withActor(actor, async tx => {
    const row = (await tx.query<{ row: Instruction }>(`SELECT ${projection} FROM public.patient_instructions i
      WHERE i.id=$1 AND i.physician_id=$2 AND EXISTS (SELECT 1 FROM public.patients p WHERE p.id=i.patient_id AND p.physician_id=$2 AND p.archived_at IS NULL)
      FOR UPDATE OF i`, [id, actor.userId])).rows[0]?.row;
    if (!row) throw new InstructionError(404, 'Instructions not found');
    if (body.contentHash !== row.content_hash) throw new InstructionError(409, 'Instructions changed. Reload and review the current version.');
    if (action === 'delete') {
      if (row.released_to_patient || row.job_status === 'running' || row.job_status === 'queued') throw new InstructionError(409, 'Remove release and finish the active job before deleting');
      await tx.query('DELETE FROM public.patient_instructions WHERE id=$1 AND physician_id=$2', [id, actor.userId]);
      return { ok: true };
    }
    if (!['review', 'print', 'release', 'unrelease'].includes(action)) throw new InstructionError(400, 'Unknown action');
    if (!row.translated_text?.trim() || !['translated', 'ready', 'released'].includes(row.status)) throw new InstructionError(409, 'A completed translation is required');
    if (action === 'review' && body.attested !== true) throw new InstructionError(400, 'Explicit review attestation is required');
    if (['print', 'release'].includes(action) && !row.reviewed_at) throw new InstructionError(409, 'Review this version before printing or release');
    const event = { review: 'reviewed', print: 'printed', release: 'released', unrelease: 'unreleased' }[action];
    await tx.query(`INSERT INTO public.patient_instruction_reviews (instruction_id,patient_id,physician_id,content_hash,action)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [id, row.patient_id, actor.userId, row.content_hash, event]);
    if (action === 'release' || action === 'unrelease') await tx.query(`UPDATE public.patient_instructions
      SET released_to_patient=$3,released_at=CASE WHEN $3 THEN now() ELSE NULL END,status=CASE WHEN $3 THEN 'released' ELSE 'translated' END
      WHERE id=$1 AND physician_id=$2`, [id, actor.userId, action === 'release']);
    return { ok: true };
  });
}

export async function retryInstruction(actor: Actor, id: string, body: Record<string, unknown>): Promise<{ ok: true }> {
  if (!uuid(id) || body.aiConsent !== true) throw new InstructionError(403, 'Consent and a valid instruction are required');
  const row = await withActor(actor, async tx => (await tx.query<{ patient_id: string }>('SELECT patient_id FROM public.patient_instructions WHERE id=$1 AND physician_id=$2', [id, actor.userId])).rows[0]);
  if (!row) throw new InstructionError(404, 'Instructions not found');
  await requireTranslationAccess(actor);
  await requireConsent(actor, row.patient_id);
  await withActor(actor, async tx => {
    const instruction = (await tx.query<{ hash: string; released_to_patient: boolean }>('SELECT public.instruction_content_hash(i) AS hash,released_to_patient FROM public.patient_instructions i WHERE id=$1 AND physician_id=$2 FOR UPDATE', [id, actor.userId])).rows[0];
    if (!instruction || instruction.hash !== body.contentHash || instruction.released_to_patient) throw new InstructionError(409, 'Instructions changed or are released');
    const prior = (await tx.query<{ status: string; attempts: number }>('SELECT status,attempts FROM public.instruction_translation_jobs WHERE instruction_id=$1 AND physician_id=$2 FOR UPDATE', [id, actor.userId])).rows[0];
    if (prior && ['queued', 'running'].includes(prior.status)) return;
    if (prior?.status === 'completed') throw new InstructionError(409, 'Translation already completed');
    if (prior && prior.attempts >= 5) throw new InstructionError(409, 'Retry limit reached; create a new draft after checking the service');
    if (prior) await tx.query(`UPDATE public.instruction_translation_jobs SET status='queued',error_code=NULL,lease_token=NULL,lease_until=NULL,boundary_fingerprint=$2,updated_at=now() WHERE instruction_id=$1`, [id, boundaryFingerprint()]);
    else await tx.query(`INSERT INTO public.instruction_translation_jobs (instruction_id,physician_id,idempotency_key,request_hash,boundary_fingerprint) VALUES ($1,$2,$3,$4,$5)`, [id, actor.userId, randomUUID(), hash(id), boundaryFingerprint()]);
    await tx.query("UPDATE public.patient_instructions SET status='pending_translation',error=NULL WHERE id=$1 AND physician_id=$2", [id, actor.userId]);
  });
  return { ok: true };
}

interface Job { id: string; instruction_id: string; physician_id: string; lease_token: string; boundary_fingerprint: string; email: string }
export async function processNextInstruction(): Promise<boolean> {
  // An expired lease is ambiguous: require explicit retry, never silently spend
  // another AI request after a crash. No completed/reviewed row is overwritten.
  await adminPool.query(`UPDATE public.instruction_translation_jobs SET status='failed',error_code='interrupted',updated_at=now()
    WHERE status='running' AND lease_until<now()`);
  const job = (await adminPool.query<Job>(`WITH picked AS (SELECT id FROM public.instruction_translation_jobs
    WHERE status='queued' AND attempts<5 ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1), claimed AS (
    UPDATE public.instruction_translation_jobs j SET status='running',attempts=attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '2 minutes',updated_at=now()
    FROM picked WHERE j.id=picked.id RETURNING j.*)
    SELECT c.*,u.email FROM claimed c JOIN public.users u ON u.id=c.physician_id`)).rows[0];
  if (!job) return false;
  const actor = { userId: job.physician_id, email: job.email };
  let code = 'translation_failed';
  try {
    const row = await withActor(actor, async tx => (await tx.query<{ source_text: string; language: string; patient_id: string; released_to_patient: boolean; content_hash: string }>('SELECT source_text,language,patient_id,released_to_patient,public.instruction_content_hash(i) AS content_hash FROM public.patient_instructions i WHERE id=$1 AND physician_id=$2', [job.instruction_id, actor.userId])).rows[0]);
    if (!row || row.released_to_patient) throw new Error('instruction_unavailable');
    if (job.boundary_fingerprint !== boundaryFingerprint()) { code = 'boundary_changed'; throw new Error(code); }
    await requireConsent(actor, row.patient_id);
    // The translation is a paid model call, counted here where it is sent and
    // before the disclosure: the account may have lapsed since it was queued.
    const unpaid = await aiAccessRefusal(actor.userId);
    if (unpaid) { code = unpaid.body.code; throw new Error(code); }
    const prompt = instructionTranslationPrompt({ sourceText: row.source_text, targetLanguage: row.language });
    await withActor(actor, tx => tx.query('SELECT public.log_phi_disclosure($1,$2,$3,$4)', [actor.userId, row.patient_id, 'ai:translate-patient-instructions', JSON.stringify({ provider: flashModel() + ' via ' + new URL(gatewayUrl()).host, prompt_chars: prompt.length, job_id: job.id })]));
    const response = await chatFetch(gatewayUrl(), { method: 'POST', signal: AbortSignal.timeout(60_000),
      headers: { Authorization: 'Bearer ' + gatewayApiKey(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...chatModel(flashModel()), messages: [{ role: 'system', content: INSTRUCTION_TRANSLATION_SYSTEM }, { role: 'user', content: prompt }] }) });
    if (!response.ok) throw new Error('gateway_failed');
    const result = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> };
    const content = result.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim() || content.length > 60000) throw new Error('invalid_translation');
    await withActor(actor, async tx => {
      // Match retry/delete lock order (instruction, then job) so a retry arriving
      // during completion cannot deadlock the worker against the request.
      await tx.query('SELECT id FROM public.patient_instructions WHERE id=$1 AND physician_id=$2 FOR UPDATE', [job.instruction_id, actor.userId]);
      const claim = await tx.query("SELECT id FROM public.instruction_translation_jobs WHERE id=$1 AND lease_token=$2 AND status='running' FOR UPDATE", [job.id, job.lease_token]);
      if (!claim.rowCount) return;
      const saved = await tx.query(`UPDATE public.patient_instructions i SET translated_text=$3,status='translated',error=NULL,released_to_patient=false,released_at=NULL
        WHERE id=$1 AND physician_id=$2 AND public.instruction_content_hash(i)=$4
        AND EXISTS (SELECT 1 FROM public.patients p WHERE p.id=i.patient_id AND p.physician_id=$2 AND p.archived_at IS NULL)`, [job.instruction_id, actor.userId, content.trim(), row.content_hash]);
      if (!saved.rowCount) { code = 'content_changed'; throw new Error(code); }
      await tx.query("UPDATE public.instruction_translation_jobs SET status='completed',lease_until=NULL,error_code=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2", [job.id, job.lease_token]);
    });
  } catch {
    // Store only fixed operational codes. Never copy upstream PHI/errors into logs.
    await adminPool.query("UPDATE public.instruction_translation_jobs SET status='failed',error_code=$3,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2 AND status='running'", [job.id, job.lease_token, code]);
  }
  return true;
}

export function startInstructionWorker(): () => Promise<void> {
  let pending: Promise<void> | null = null;
  const tick = () => { if (!pending) pending = processNextInstruction().then(() => undefined).catch(() => console.error('[instruction-worker] unavailable')).finally(() => { pending = null; }); };
  const timer = setInterval(tick, 5000); timer.unref();
  return async () => { clearInterval(timer); await pending; };
}
