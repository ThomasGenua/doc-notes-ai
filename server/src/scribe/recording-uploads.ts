import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { withActor, withoutActor, type Actor, type Executor } from '../db.js';
import { InstructionError } from '../instructions/shared.js';
import { ownsKey } from '../storage/ownsKey.js';
import { recordingObjectStore, RECORDING_UPLOAD_TTL, type RecordingObject, type RecordingObjectStore } from './recording-object-store.js';

interface Recording {
  id: string; physician_id: string; patient_id: string | null; segment_keys: string[];
  duration_seconds: number; status: string; updated_at: Date;
}
interface Upload extends RecordingObject {
  id: string; physician_id: string; recording_id: string; position: number;
  duration_seconds: number; state: 'pending' | 'verified' | 'retired' | 'deleted';
}
const keyList = z.array(z.string().min(1).max(512)).max(4096);
const identity = z.object({ recordingId: z.uuid() });
const reserveInput = identity.extend({ priorKeys: keyList, sha256: z.string().regex(/^[a-f0-9]{64}$/),
  byteSize: z.number().int().min(46).max(64 * 1024 * 1024), durationSeconds: z.number().int().min(0).max(86400) }).strict();
const completeInput = identity.extend({ uploadId: z.uuid() }).strict();
const recoveryInput = identity.extend({ patientId: z.uuid().nullable(), expectedKeys: keyList }).strict();
const closeInput = identity.extend({ status: z.enum(['claimed', 'discarded']) }).strict();
function fail(status: number, message: string): never { throw new InstructionError(status, message); }
function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const value = schema.safeParse(body);
  if (!value.success) fail(400, 'Invalid recording operation');
  return value.data;
}
const sameKeys = (left: string[], right: string[]) => left.length === right.length && left.every((key, i) => key === right[i]);
async function allowWrite(tx: Executor) { await tx.query("SELECT set_config('app.recording_upload_write','on',true)"); }
async function lockedRecording(tx: Executor, actor: Actor, id: string): Promise<Recording> {
  const row = (await tx.query<Recording>('SELECT * FROM public.encounter_recordings WHERE id=$1 AND physician_id=$2 FOR UPDATE', [id, actor.userId])).rows[0];
  if (!row) fail(404, 'Recording not found');
  return row;
}
function requireOpen(row: Recording) { if (row.status !== 'recording') fail(409, 'This recording is closed. Reload before continuing.'); }
function result(row: Recording, upload: Upload) {
  return { uploadId: upload.id, key: upload.object_key, keys: row.segment_keys.slice(0, upload.position + 1), verified: upload.state === 'verified' };
}

/** Reservations and their recording pointers commit before any upload URL exists. */
async function reserve(actor: Actor, body: unknown, store: RecordingObjectStore) {
  const input = parse(reserveInput, body);
  const reserved = await withActor(actor, async tx => {
    const recording = await lockedRecording(tx, actor, input.recordingId);
    requireOpen(recording);
    if (!recording.patient_id || !(await tx.query('SELECT id FROM public.patients WHERE id=$1 AND physician_id=$2 AND archived_at IS NULL', [recording.patient_id, actor.userId])).rowCount) fail(403, 'Choose an active patient before recording.');
    if (!input.priorKeys.every(key => ownsKey(key, actor.userId))) fail(403, 'Invalid recording storage reference');
    const position = input.priorKeys.length;
    let upload = (await tx.query<Upload>('SELECT * FROM public.recording_upload_reservations WHERE recording_id=$1 AND position=$2 AND physician_id=$3 FOR UPDATE', [recording.id, position, actor.userId])).rows[0];
    if (!sameKeys(recording.segment_keys.slice(0, position), input.priorKeys)) fail(409, 'This recording changed elsewhere. Reload before continuing.');
    const signedUntil = new Date(Date.now() + RECORDING_UPLOAD_TTL * 1000);
    if (upload) {
      if (upload.sha256 !== input.sha256 || upload.byte_size !== input.byteSize || upload.duration_seconds !== input.durationSeconds || recording.segment_keys[position] !== upload.object_key) fail(409, 'Different audio already occupies this recording position. Your local audio has been kept.');
      if (!['pending', 'verified'].includes(upload.state)) fail(409, 'This upload is closed. Reload before continuing.');
      if (upload.state === 'pending') {
        upload = (await tx.query<Upload>('UPDATE public.recording_upload_reservations SET signed_until=GREATEST(signed_until,$2) WHERE id=$1 RETURNING *', [upload.id, signedUntil])).rows[0]!;
        await allowWrite(tx);
        await tx.query('UPDATE public.encounter_recordings SET updated_at=now() WHERE id=$1', [recording.id]);
      }
    } else {
      if (position >= 4096 || recording.segment_keys.length !== position) fail(409, 'This recording changed elsewhere. Reload before continuing.');
      if ((await tx.query("SELECT id FROM public.recording_upload_reservations WHERE recording_id=$1 AND state='pending' LIMIT 1", [recording.id])).rowCount) fail(409, 'An earlier audio segment still needs confirmation.');
      if (input.durationSeconds < recording.duration_seconds) fail(409, 'Recording duration moved backwards. Reload before continuing.');
      const id = randomUUID(), key = `${actor.userId}/recordings/${recording.id}/${id}.wav`;
      upload = (await tx.query<Upload>(`INSERT INTO public.recording_upload_reservations
        (id,physician_id,recording_id,position,object_key,sha256,byte_size,duration_seconds,signed_until)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [id, actor.userId, recording.id, position, key, input.sha256, input.byteSize, input.durationSeconds, signedUntil])).rows[0]!;
      await allowWrite(tx);
      recording.segment_keys = [...recording.segment_keys, key];
      await tx.query('UPDATE public.encounter_recordings SET segment_keys=$2,updated_at=now() WHERE id=$1', [recording.id, recording.segment_keys]);
    }
    return { recording, upload };
  });
  const receipt = result(reserved.recording, reserved.upload);
  if (receipt.verified) return receipt;
  return { ...receipt, ...(await store.sign(reserved.upload)) };
}

/** HEAD is outside the transaction; identity/state are locked and checked again before completion. */
async function complete(actor: Actor, body: unknown, store: RecordingObjectStore) {
  const input = parse(completeInput, body);
  const candidate = await withActor(actor, async tx => {
    const recording = await lockedRecording(tx, actor, input.recordingId);
    requireOpen(recording);
    const upload = (await tx.query<Upload>('SELECT * FROM public.recording_upload_reservations WHERE id=$1 AND recording_id=$2 AND physician_id=$3', [input.uploadId, recording.id, actor.userId])).rows[0];
    if (!upload) fail(404, 'Upload not found');
    if (!['pending', 'verified'].includes(upload.state)) fail(409, 'This upload is closed.');
    if (recording.segment_keys[upload.position] !== upload.object_key) fail(409, 'Recording contents changed. Reload before continuing.');
    return { recording, upload };
  });
  const stored = await store.inspect(candidate.upload.object_key);
  if (!stored) fail(409, 'Audio upload is not complete. Keep this tab open and retry the recovery save.');
  if (stored.bytes !== candidate.upload.byte_size || stored.checksum !== Buffer.from(candidate.upload.sha256, 'hex').toString('base64') || !stored.encrypted) fail(409, 'Stored audio could not be verified. No partial recovery is allowed.');
  return withActor(actor, async tx => {
    const recording = await lockedRecording(tx, actor, input.recordingId);
    requireOpen(recording);
    const upload = (await tx.query<Upload>('SELECT * FROM public.recording_upload_reservations WHERE id=$1 AND physician_id=$2 FOR UPDATE', [input.uploadId, actor.userId])).rows[0];
    if (!upload || !['pending', 'verified'].includes(upload.state) || recording.segment_keys[upload.position] !== upload.object_key) fail(409, 'Recording changed while confirming the upload.');
    await tx.query("UPDATE public.recording_upload_reservations SET state='verified',verified_at=COALESCE(verified_at,now()) WHERE id=$1", [upload.id]);
    await allowWrite(tx);
    await tx.query('UPDATE public.encounter_recordings SET duration_seconds=GREATEST(duration_seconds,$2),updated_at=now() WHERE id=$1', [recording.id, upload.duration_seconds]);
    return result(recording, { ...upload, state: 'verified' });
  });
}

async function reconcile(actor: Actor, body: unknown, store: RecordingObjectStore) {
  const input = parse(recoveryInput, body);
  const check = async (tx: Executor) => {
    const recording = await lockedRecording(tx, actor, input.recordingId);
    requireOpen(recording);
    if (recording.patient_id !== input.patientId || !sameKeys(recording.segment_keys, input.expectedKeys)) fail(409, 'Recording patient or audio changed. Reload before recovery.');
    return recording;
  };
  const pending = await withActor(actor, async tx => {
    const recording = await check(tx);
    return (await tx.query<Upload>("SELECT * FROM public.recording_upload_reservations WHERE recording_id=$1 AND physician_id=$2 AND state IN ('pending','verified') ORDER BY position", [recording.id, actor.userId])).rows;
  });
  for (let offset = 0; offset < pending.length; offset += 4) {
    await Promise.all(pending.slice(offset, offset + 4).map(upload => complete(actor, { recordingId: input.recordingId, uploadId: upload.id }, store)));
  }
  return withActor(actor, async tx => {
    const recording = await check(tx);
    if ((await tx.query("SELECT id FROM public.recording_upload_reservations WHERE recording_id=$1 AND state<>'verified'", [recording.id])).rowCount) fail(409, 'This recording contains unfinished audio. No partial recovery is allowed.');
    const capture=(await tx.query('SELECT segments FROM private.native_capture_imports WHERE recording_id=$1 AND physician_id=$2',[recording.id,actor.userId])).rows[0];
    if(capture) {
      const verified=await tx.query(`SELECT object_key FROM public.recording_upload_reservations
        WHERE recording_id=$1 AND physician_id=$2 AND state='verified' ORDER BY position`,[recording.id,actor.userId]);
      if(capture.segments!==recording.segment_keys.length || !sameKeys(verified.rows.map(r=>r.object_key),recording.segment_keys))
        fail(409,'The phone recording is still transferring. Keep its local copy.');
      await tx.query('UPDATE private.native_capture_imports SET verified_at=coalesce(verified_at,now()) WHERE recording_id=$1',[recording.id]);
    }
    return { keys: recording.segment_keys, verified: true };
  });
}

async function close(actor: Actor, body: unknown, store: RecordingObjectStore) {
  const input = parse(closeInput, body);
  const keys = await withActor(actor, async tx => {
    const recording = await lockedRecording(tx, actor, input.recordingId);
    if (input.status === 'claimed' && recording.status !== 'claimed') fail(409, 'The note has not claimed this complete recording. Audio has been kept.');
    if (!['recording', input.status].includes(recording.status)) fail(409, 'Recording was closed differently. Reload before continuing.');
    if (!recording.segment_keys.every(key => ownsKey(key, actor.userId))) fail(403, 'Invalid recording storage reference');
    await allowWrite(tx);
    await tx.query('UPDATE public.encounter_recordings SET status=$2,updated_at=now() WHERE id=$1', [recording.id, input.status]);
    // Do not remove the ledger yet: a previously issued PUT can still arrive.
    await tx.query("UPDATE public.recording_upload_reservations SET state='retired' WHERE recording_id=$1 AND physician_id=$2 AND state<>'deleted'", [recording.id, actor.userId]);
    return recording.segment_keys;
  });
  for (const key of keys) await store.remove(key);
  await withActor(actor, async tx => {
    const recording = await lockedRecording(tx, actor, input.recordingId);
    if (recording.status !== input.status) fail(409, 'Recording changed during cleanup.');
    await allowWrite(tx);
    await tx.query("UPDATE public.encounter_recordings SET segment_keys='{}',updated_at=now() WHERE id=$1", [recording.id]);
  });
  return { closed: true, finalCleanupPending: true };
}

export async function recordingUploadAction(actor: Actor, action: string, body: unknown, store: RecordingObjectStore = recordingObjectStore) {
  if (action === 'reserve') return reserve(actor, body, store);
  if (action === 'complete') return complete(actor, body, store);
  if (action === 'reconcile') return reconcile(actor, body, store);
  if (action === 'close') return close(actor, body, store);
  fail(404, 'Unknown recording operation');
}

/** Bounded delayed cleanup, including keys whose chart/account was deleted. No audio in logs. */
/**
 * Removes working audio nobody needs any more: replaced or closed uploads, and
 * recordings left open for two days. A recording left open for a patient whose
 * chart is on legal hold stays until the hold is released.
 */
export async function purgeRecordingUploads(options: { dryRun?: boolean; store?: RecordingObjectStore } = {}) {
  const store = options.store ?? recordingObjectStore;
  const candidates = await withoutActor(async tx => (await tx.query<Upload>(`SELECT u.* FROM public.recording_upload_reservations u
    LEFT JOIN public.encounter_recordings r ON r.id=u.recording_id AND r.physician_id=u.physician_id
    WHERE (u.state<>'deleted' OR u.deleted_at > now()-interval '7 days')
      AND (u.last_cleanup_at IS NULL OR u.last_cleanup_at < now()-interval '1 hour')
      AND u.signed_until < now()-interval '1 minute'
      AND (u.state='retired' OR r.id IS NULL OR r.status<>'recording' OR (r.updated_at < now()-interval '48 hours'
        AND NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.id=r.patient_id AND p.legal_hold)))
    ORDER BY u.last_cleanup_at NULLS FIRST, u.signed_until LIMIT 100`)).rows);
  if (options.dryRun) return { eligible: candidates.length, deleted: 0, failed: 0 };
  let deleted = 0, failed = 0;
  for (const candidate of candidates) {
    try {
      const claimed = await withoutActor(async tx => {
        // Same parent-before-upload lock order as reserve/complete/close.
        const recording = (await tx.query<Recording>('SELECT * FROM public.encounter_recordings WHERE id=$1 AND physician_id=$2 FOR UPDATE', [candidate.recording_id, candidate.physician_id])).rows[0];
        const upload = (await tx.query<Upload>("SELECT * FROM public.recording_upload_reservations WHERE id=$1 AND signed_until < now()-interval '1 minute' AND (last_cleanup_at IS NULL OR last_cleanup_at < now()-interval '1 hour') FOR UPDATE", [candidate.id])).rows[0];
        if (!upload) return false;
        if (recording?.status === 'recording') {
          const expired = (await tx.query(`SELECT r.id FROM public.encounter_recordings r WHERE r.id=$1 AND r.updated_at < now()-interval '48 hours'
            AND NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.id=r.patient_id AND p.legal_hold)`, [recording.id])).rowCount;
          if (!expired) return false;
          await allowWrite(tx);
          await tx.query("UPDATE public.encounter_recordings SET status='expired',updated_at=now() WHERE id=$1", [recording.id]);
        }
        if (!ownsKey(upload.object_key, upload.physician_id)) fail(403, 'Invalid cleanup storage reference');
        await tx.query("UPDATE public.recording_upload_reservations SET state='retired',last_cleanup_at=now() WHERE id=$1", [upload.id]);
        return true;
      });
      if (!claimed) continue;
      await store.remove(candidate.object_key);
      await withoutActor(async tx => {
        // Keep the reference on any failed delete or failed database write.
        await tx.query('SELECT id FROM public.encounter_recordings WHERE id=$1 FOR UPDATE', [candidate.recording_id]);
        await tx.query("UPDATE public.recording_upload_reservations SET state='deleted',deleted_at=COALESCE(deleted_at,now()) WHERE id=$1 AND state='retired'", [candidate.id]);
        await allowWrite(tx);
        await tx.query("UPDATE public.encounter_recordings SET segment_keys=array_remove(segment_keys,$2) WHERE id=$1 AND physician_id=$3 AND status<>'recording'", [candidate.recording_id, candidate.object_key, candidate.physician_id]);
      });
      deleted++;
    } catch { failed++; }
  }
  // Retain the closed identity while its recording exists: a very stale tab
  // must not regain generic pointer-write access after tombstone cleanup.
  await withoutActor(tx => tx.query(`DELETE FROM public.recording_upload_reservations u
    WHERE state='deleted' AND deleted_at < now()-interval '7 days'
      AND NOT EXISTS (SELECT 1 FROM public.encounter_recordings r WHERE r.id=u.recording_id)`));
  return { eligible: candidates.length, deleted, failed };
}
