import { createHash, randomUUID } from 'node:crypto';
import { withActor, type Actor } from '../db.js';
import { InstructionError, requireInstructionChart, uuid } from '../instructions/shared.js';
import type { ZodIssue } from 'zod';
import { workspacePayload, workspaceNote } from './validation.js';
import {validSpeakerTransition} from './speaker-transition.js';
import { selectedIntake } from '../clinical/connected/intake.js';
import { writing as allowConnectedWrite } from '../clinical/connected/shared.js';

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

export async function workspaceAction(actor: Actor, action: string, body: Record<string, unknown>) {
  if (!['load','save','takeover','discard','attach','recover','recovery-status'].includes(action)) fail(400, 'Unknown workspace action');
  const { patientId, appointmentId = null } = body;
  if (!uuid(patientId) || (appointmentId !== null && !uuid(appointmentId))) fail(400, 'Invalid visit reference');
  const writing = !['load', 'recovery-status'].includes(action);
  const recovery = action === 'recover' || action === 'recovery-status';
  if (body.createId != null && !uuid(body.createId)) fail(400, 'Invalid new workspace reference');
  if (recovery && (!uuid(body.recordingId) || !uuid(body.id ?? body.createId))) fail(400, 'A recording and original visit are required');
  if (writing && (!uuid(body.sessionId) || !uuid(body.mutationId) || !Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 0)) fail(400, 'A session, version and mutation key are required');
  const parsed = action === 'save' || action === 'recover' ? workspacePayload.safeParse(body.payload) : null;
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
    [actor.userId, patientId, appointmentId, body.id ?? body.createId ?? null])).rows[0];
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
    if (recovery) {
      const visitId = body.id ?? body.createId;
      const receipt = (await tx.query('SELECT workspace_id,payload_hash FROM public.desktop_recovery_imports WHERE physician_id=$1 AND recording_id=$2', [actor.userId, body.recordingId])).rows[0];
      if (action === 'recovery-status') {
        const visit = (await tx.query<WorkspaceRow>('SELECT * FROM public.scribe_workspaces WHERE id=$1 AND physician_id=$2', [visitId, actor.userId])).rows[0];
        return { imported: Boolean(receipt), available: !receipt && (!visit || (visit.patient_id === patientId && visit.appointment_id === appointmentId && visit.state === 'active' && !workspacePayload.parse(visit.payload).transcript && !workspacePayload.parse(visit.payload).note)) };
      }
      if (receipt) {
        if (!prior || receipt.workspace_id !== visitId || prior.id !== visitId || receipt.payload_hash !== hash || prior.owner_session !== body.sessionId || prior.state !== 'active') fail(409, 'This recording was already imported. Reload the original saved visit.');
        return prior;
      }
      if (!payload?.transcript.trim() || payload.note || payload.aiDraft || payload.turns.length || payload.review) fail(400, 'Recovery imports reviewed transcript text only');
      if (prior && (prior.id !== visitId || prior.state !== 'active' || workspacePayload.parse(prior.payload).transcript || workspacePayload.parse(prior.payload).note)) fail(409, 'Recovery requires the original empty visit');
    }
    if (body.id && !prior) fail(404, 'Workspace not found');
    if (body.createId && prior && prior.id !== body.createId) fail(409, 'A different visit already exists. Reload before continuing.');
    if (prior && prior.mutation_id === body.mutationId) {
      if (prior.payload_hash !== hash) fail(409, 'Mutation key reused with different contents');
      return prior;
    }
    if (prior && prior.state !== 'active') fail(409, 'This visit is already closed. Reload before starting another visit.');
    if ((prior?.version ?? 0) !== body.expectedVersion) fail(409, 'This visit changed on another device. Your local text has not been overwritten.');
    if (prior && action !== 'takeover' && prior.owner_session !== body.sessionId) fail(409, 'This visit is open on another device. Take over explicitly before editing.');
    if (action === 'takeover' && (!prior || body.confirmPatient !== true)) fail(400, 'Confirm the patient before taking over');
    if (payload && (action === 'save' || action === 'recover')) {
      // Leave ordinary and legacy workspaces on their existing save path.
      const priorValue = prior?.payload as {speakerFork?: unknown; previousSpeakerDrafts?: unknown} | undefined;
      const hasVersions = Boolean(payload.previousSpeakerDrafts?.length);
      if ((priorValue?.speakerFork || priorValue?.previousSpeakerDrafts || hasVersions) &&
          (!prior || !validSpeakerTransition(workspacePayload.parse(prior.payload), payload))) {
        fail(409, 'Reload the saved speaker correction. Prior edited versions cannot be discarded or replaced.');
      }
    }
    if (!prior) {
      if (action !== 'save' && action !== 'recover') fail(409, 'Start a workspace first');
      const created = (await tx.query(`INSERT INTO public.scribe_workspaces
        (physician_id,patient_id,appointment_id,owner_session,payload,mutation_id,payload_hash,id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [actor.userId, patientId, appointmentId, body.sessionId, payload, body.mutationId, hash, body.createId ?? randomUUID()])).rows[0];
      if (action === 'recover') await tx.query('INSERT INTO public.desktop_recovery_imports(physician_id,recording_id,workspace_id,payload_hash) VALUES($1,$2,$3,$4)', [actor.userId, body.recordingId, created.id, hash]);
      return created;
    }
    let noteId: string | null = null;
    if (action === 'attach' && note?.success) {
      const saved = workspacePayload.parse(prior.payload);
      if (saved.speakerFork || saved.isDraft || saved.note !== note.data.notes) fail(409, 'Save and finalise the current draft before attaching');
      if (note.data.audio_path && !note.data.audio_path.startsWith(`${actor.userId}/`)) fail(403, 'Audio does not belong to this clinician');
      const patient = (await tx.query<{first_name: string; last_name: string}>('SELECT first_name,last_name FROM public.patients WHERE id=$1 AND physician_id=$2', [patientId, actor.userId])).rows[0]!;
      // Ownership check, insertion and workspace closure share this transaction.
      // Another device cannot take over between them; a lost response is replayed
      // using the same mutation ID, not inserted as a second clinical note.
      noteId = prior.id;
      if (saved.intakeSelection && saved.intakeSelection.appointmentId !== appointmentId) fail(409, 'The selected intake belongs to a different appointment');
      const intakeContext = saved.intakeSelection ? await selectedIntake(tx, actor, String(patientId), saved.intakeSelection) : null;
      if (intakeContext) await allowConnectedWrite(tx);
      await tx.query(`INSERT INTO public.patient_notes
        (id,physician_id,patient_id,appointment_id,patient_name,status,chief_complaint,notes,diagnosis,treatment_plan,
         transcript,transcript_turns,audio_path,audio_duration_seconds,sections,template_name,encounter_language,note_language,ai_draft,intake_context)
        VALUES($1,$2,$3,$4,$5,'soap_pending',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb)`,
      [noteId, actor.userId, patientId, appointmentId, `${patient.first_name} ${patient.last_name}`, note.data.chief_complaint,
        saved.note, note.data.diagnosis, note.data.treatment_plan, saved.transcript, JSON.stringify(saved.turns),
        note.data.audio_path, note.data.audio_duration_seconds, note.data.sections ? JSON.stringify(note.data.sections) : null, saved.templateName,
        saved.preferences.encounterLanguage, saved.preferences.noteLanguage, saved.aiDraft, intakeContext ? JSON.stringify(intakeContext) : null]);
      // The transcript has reached a note, so the recordings behind it stop
      // being offered for recovery in the same transaction — a lost response
      // followed by a reload must not put them back. Only recordings whose every
      // segment is in the transcript: audio that was captured but never
      // transcribed stays open, and stays recoverable.
      const included = saved.includedRecordingIds;
      if (included.length) {
        await tx.query("SELECT set_config('app.recording_upload_write','on',true)");
        await tx.query(`UPDATE public.encounter_recordings SET status='claimed', updated_at=now()
          WHERE physician_id=$1 AND patient_id=$2 AND status='recording' AND id=ANY($3::uuid[])
          AND NOT EXISTS (SELECT 1 FROM private.native_capture_imports c WHERE c.recording_id=encounter_recordings.id AND c.verified_at IS NULL)
          AND cardinality(segment_keys) <= COALESCE(($4::jsonb ->> id::text)::int, cardinality(segment_keys))`,
        [actor.userId, patientId, included, JSON.stringify(saved.includedSegments ?? {})]);
      }
    }
    const state = action === 'discard' ? 'discarded' : action === 'attach' ? 'attached' : 'active';
    if (action === 'recover') await tx.query('INSERT INTO public.desktop_recovery_imports(physician_id,recording_id,workspace_id,payload_hash) VALUES($1,$2,$3,$4)', [actor.userId, body.recordingId, prior.id, hash]);
    return (await tx.query(`UPDATE public.scribe_workspaces SET owner_session=$3,version=version+1,
      payload=CASE WHEN $4 IN ('save','recover') THEN $5::jsonb WHEN $4 IN ('discard','attach') THEN '{}'::jsonb ELSE payload END,
      state=$6,note_id=$7,mutation_id=$8,payload_hash=$9,updated_at=now()
      WHERE id=$1 AND physician_id=$2 RETURNING *`,
    [prior.id, actor.userId, body.sessionId, action, payload, state, noteId, body.mutationId, hash])).rows[0];
  });
}
