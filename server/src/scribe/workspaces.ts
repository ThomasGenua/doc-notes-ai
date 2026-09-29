import { createHash } from 'node:crypto';
import { withActor, type Actor } from '../db.js';
import { InstructionError, requireInstructionChart, uuid } from '../instructions/shared.js';
import type { ZodIssue } from 'zod';
import { workspacePayload, workspaceNote } from './validation.js';

interface WorkspaceRow {
  id: string; patient_id: string; appointment_id: string | null; owner_session: string;
  version: number; payload: unknown; state: string; note_id: string | null;
  mutation_id: string; payload_hash: string;
}
const fail = (status: number, message: string): never => { throw new InstructionError(status, message); };

/**
 * A closed visit is still offered back (with its note) for this long, so a lost
 * attach acknowledgement followed by a reload shows "already attached" rather
 * than an empty editor. Matches the recording recovery window in the client.
 */
const ATTACHED_OFFER_HOURS = 36;

/**
 * Which field was refused and why, without echoing what it contained: workspace
 * contents are patient data. Issue codes and paths are structure, not content.
 */
export function describeIssues(issues: readonly ZodIssue[], subject = 'workspace'): string {
  const reason = (issue: ZodIssue) => {
    if (issue.code === 'too_small') return 'is empty or too short';
    if (issue.code === 'too_big') return 'is too long';
    if (issue.code === 'unrecognized_keys') return 'has fields that are not allowed';
    if (issue.code === 'custom') return issue.message;
    return 'is not valid';
  };
  const first = issues[0];
  if (!first) return `Invalid ${subject} contents`;
  const where = first.path.length ? first.path.join('.') : subject;
  return `Invalid ${subject} contents: ${where} ${reason(first)}`;
}

/**
 * Database failures that are the request's fault, or another device's, told
 * apart from a genuinely unconfirmed operation. A 500 makes the client hold the
 * same request for retry with no reason; a 4xx tells it the write did not
 * commit and why.
 */
export function workspaceFailure(error: unknown): InstructionError | null {
  if (error instanceof InstructionError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  if (code === '23505') return new InstructionError(409, 'This visit was just opened on another device. Reload to continue.');
  if (code === '23503') return new InstructionError(409, 'The chart, visit or note for this workspace no longer exists. Reload to continue.');
  if (code === '40001') return new InstructionError(409, 'This visit changed on another device. Reload to continue.');
  if (code === '42501') return new InstructionError(403, 'This chart can no longer be edited here.');
  if (code === '23514') return new InstructionError(400, 'Invalid workspace contents: the saved visit is too large');
  if (code === '22P02' || code === '22023') return new InstructionError(400, 'Invalid workspace reference');
  return null;
}

export async function workspaceAction(actor: Actor, action: string, body: Record<string, unknown>) {
  if (!['load','save','takeover','discard','attach'].includes(action)) fail(400, 'Unknown workspace action');
  const { patientId, appointmentId = null } = body;
  if (!uuid(patientId) || (appointmentId !== null && !uuid(appointmentId))) fail(400, 'Invalid visit reference');
  const writing = action !== 'load';
  if (writing && (!uuid(body.sessionId) || !uuid(body.mutationId) || !Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 0)) fail(400, 'A session, version and mutation key are required');
  const parsed = action === 'save' ? workspacePayload.safeParse(body.payload) : null;
  if (parsed && !parsed.success) fail(400, describeIssues(parsed.error.issues));
  const payload = parsed?.success ? parsed.data : null;
  const note = action === 'attach' ? workspaceNote.safeParse(body.note) : null;
  if (note && !note.success) fail(400, describeIssues(note.error.issues, 'note'));
  const hash = createHash('sha256').update(JSON.stringify([action, body.sessionId, payload, note?.success ? note.data : null])).digest('hex');
  return withActor(actor, async tx => {
    await requireInstructionChart(tx, actor, patientId);
    if (appointmentId) {
      const appointment = await tx.query('SELECT id FROM public.appointments WHERE id=$1 AND patient_id=$2 AND physician_id=$3', [appointmentId, patientId, actor.userId]);
      if (!appointment.rowCount) fail(403, 'Appointment does not belong to this chart');
    }
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`scribe:${actor.userId}:${patientId}:${appointmentId ?? ''}`]);
    // A supplied ID names one visit, including its tombstone. Never resurrect a
    // completed workspace by treating a missing active row as an empty editor.
    if (body.id != null && !uuid(body.id)) fail(400, 'Invalid workspace reference');
    const prior = (await tx.query<WorkspaceRow>(`SELECT * FROM public.scribe_workspaces
      WHERE physician_id=$1 AND patient_id=$2 AND appointment_id IS NOT DISTINCT FROM $3::uuid
      AND (($4::uuid IS NOT NULL AND id=$4) OR ($4::uuid IS NULL AND state='active')) FOR UPDATE`,
    [actor.userId, patientId, appointmentId, body.id ?? null])).rows[0];
    if (action === 'load') {
      if (prior || body.id) return prior ?? null;
      // No open visit. If the last one for this scope was attached and its note
      // still exists, say so: the acknowledgement of an attach can be lost, and
      // an empty editor would invite writing the visit a second time.
      const closed = (await tx.query<WorkspaceRow & { updated_at: Date }>(`SELECT * FROM public.scribe_workspaces
        WHERE physician_id=$1 AND patient_id=$2 AND appointment_id IS NOT DISTINCT FROM $3::uuid AND state<>'active'
        ORDER BY updated_at DESC LIMIT 1`, [actor.userId, patientId, appointmentId])).rows[0];
      if (closed?.state !== 'attached' || !closed.note_id) return null;
      // A visit tied to an appointment is one note for good; a walk-in scope is
      // reused for the next patient visit, so it is only offered while recent.
      const recent = Date.now() - new Date(closed.updated_at).getTime() <= ATTACHED_OFFER_HOURS * 3600_000;
      return appointmentId || recent ? closed : null;
    }
    if (body.id && !prior) fail(404, 'Workspace not found');
    if (prior && prior.mutation_id === body.mutationId) {
      if (prior.payload_hash !== hash) fail(409, 'Mutation key reused with different contents');
      return prior;
    }
    if (prior && prior.state !== 'active') fail(409, 'This visit is already closed. Reload before starting another visit.');
    if ((prior?.version ?? 0) !== body.expectedVersion) fail(409, 'This visit changed on another device. Your local text has not been overwritten.');
    if (prior && action !== 'takeover' && prior.owner_session !== body.sessionId) fail(409, 'This visit is open on another device. Take over explicitly before editing.');
    if (action === 'takeover' && (!prior || body.confirmPatient !== true)) fail(400, 'Confirm the patient before taking over');
    if (!prior) {
      if (action !== 'save') fail(409, 'Start a workspace first');
      return (await tx.query(`INSERT INTO public.scribe_workspaces
        (physician_id,patient_id,appointment_id,owner_session,payload,mutation_id,payload_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [actor.userId, patientId, appointmentId, body.sessionId, payload, body.mutationId, hash])).rows[0];
    }
    let noteId: string | null = null;
    if (action === 'attach' && note?.success) {
      const saved = workspacePayload.parse(prior.payload);
      if (saved.isDraft || saved.note !== note.data.notes) fail(409, 'Save and finalise the current draft before attaching');
      if (note.data.audio_path && !note.data.audio_path.startsWith(`${actor.userId}/`)) fail(403, 'Audio does not belong to this clinician');
      const patient = (await tx.query<{first_name: string; last_name: string}>('SELECT first_name,last_name FROM public.patients WHERE id=$1 AND physician_id=$2', [patientId, actor.userId])).rows[0]!;
      // Ownership check, insertion and workspace closure share this transaction.
      // Another device cannot take over between them; a lost response is replayed
      // using the same mutation ID, not inserted as a second clinical note.
      noteId = prior.id;
      await tx.query(`INSERT INTO public.patient_notes
        (id,physician_id,patient_id,appointment_id,patient_name,status,chief_complaint,notes,diagnosis,treatment_plan,
         transcript,transcript_turns,audio_path,audio_duration_seconds,sections,template_name,encounter_language,note_language,ai_draft)
        VALUES($1,$2,$3,$4,$5,'soap_pending',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [noteId, actor.userId, patientId, appointmentId, `${patient.first_name} ${patient.last_name}`, note.data.chief_complaint,
        saved.note, note.data.diagnosis, note.data.treatment_plan, saved.transcript, JSON.stringify(saved.turns),
        note.data.audio_path, note.data.audio_duration_seconds, note.data.sections ? JSON.stringify(note.data.sections) : null, saved.templateName,
        saved.preferences.encounterLanguage, saved.preferences.noteLanguage, saved.aiDraft]);
      // The transcript has reached a note, so the recordings behind it stop
      // being offered for recovery in the same transaction — a lost response
      // followed by a reload must not put them back. Only recordings whose every
      // segment is in the transcript: audio that was captured but never
      // transcribed stays open, and stays recoverable.
      const included = saved.includedRecordingIds;
      if (included.length) {
        await tx.query(`UPDATE public.encounter_recordings SET status='claimed', updated_at=now()
          WHERE physician_id=$1 AND patient_id=$2 AND status='recording' AND id=ANY($3::uuid[])
          AND cardinality(segment_keys) <= COALESCE(($4::jsonb ->> id::text)::int, cardinality(segment_keys))`,
        [actor.userId, patientId, included, JSON.stringify(saved.includedSegments ?? {})]);
      }
    }
    const state = action === 'discard' ? 'discarded' : action === 'attach' ? 'attached' : 'active';
    return (await tx.query(`UPDATE public.scribe_workspaces SET owner_session=$3,version=version+1,
      payload=CASE WHEN $4='save' THEN $5::jsonb WHEN $4 IN ('discard','attach') THEN '{}'::jsonb ELSE payload END,
      state=$6,note_id=$7,mutation_id=$8,payload_hash=$9,updated_at=now()
      WHERE id=$1 AND physician_id=$2 RETURNING *`,
    [prior.id, actor.userId, body.sessionId, action, payload, state, noteId, body.mutationId, hash])).rows[0];
  });
}
