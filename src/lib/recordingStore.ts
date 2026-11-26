/**
 * Getting encounter audio out of the tab it was captured in.
 *
 * Every function here is checked and reports its own failure. A flush that
 * fails silently is worse than no flush at all: the clinician keeps recording
 * believing the audio is safe, and finds out it was not only when they need it.
 */
import { supabase } from '@/integrations/supabase/client';
import { apiPost, transcribeAudio } from './api/client';
import { encodeWav } from './audio';
import type { OpenRecording } from './recordingRecovery';

const BUCKET = 'patient-documents';

// The server owns durable identity before PUT. This memory cache only avoids
// redundant uploads during an in-tab retry; reload recovery uses its ledger.
const uploadedBatches = new WeakMap<Int16Array[], {
  recordingId: string;
  priorKeys: string;
  durationSeconds: number;
  blob: Blob;
  sha256: string;
  uploadId?: string;
  putConfirmed: boolean;
}>();
interface UploadReceipt { uploadId: string; key: string; keys: string[]; verified: boolean; url?: string; headers?: Record<string, string> }

export interface RecordingHandle {
  id: string;
  segmentKeys: string[];
  durationSeconds: number;
  /** Text may complete before this batch's storage acknowledgement arrives. */
  pendingSegment?: boolean;
}

type Result<T> = { data: T | null; error: { message: string } | null };

/** Opens a recording so the segments have somewhere to belong. */
export async function openRecording(args: {
  physicianId: string;
  patientId: string | null;
  appointmentId?: string | null;
  /** Optional caller-generated id. A retried handoff reuses the same row. */
  id?: string;
}): Promise<Result<RecordingHandle>> {
  const { data, error } = await supabase
    .from('encounter_recordings')
    .insert({
      ...(args.id ? { id: args.id } : {}),
      physician_id: args.physicianId,
      patient_id: args.patientId,
      appointment_id: args.appointmentId ?? null,
    })
    .select('id,segment_keys,duration_seconds')
    .single();
  if (error && args.id) {
    // A lost insert acknowledgement or a second handoff finds the same row.
    // Never adopt a row owned by another clinician.
    const existing = await supabase
      .from('encounter_recordings')
      .select('id,segment_keys,duration_seconds')
      .eq('id', args.id)
      .eq('physician_id', args.physicianId)
      .maybeSingle();
    if (existing.data && !existing.error) {
      const row = existing.data as { id: string; segment_keys: string[]; duration_seconds: number };
      return { data: { id: row.id, segmentKeys: row.segment_keys, durationSeconds: row.duration_seconds }, error: null };
    }
  }
  if (error || !data) {
    return { data: null, error: { message: error?.message ?? 'Could not open the recording' } };
  }
  const row = data as { id: string; segment_keys?: string[]; duration_seconds?: number };
  return { data: { id: row.id, segmentKeys: row.segment_keys ?? [], durationSeconds: row.duration_seconds ?? 0 }, error: null };
}

/** Reads an existing recording without opening a new empty one. */
export async function findRecording(args: { id: string; physicianId: string }): Promise<Result<RecordingHandle | null>> {
  const { data, error } = await supabase
    .from('encounter_recordings')
    .select('id,segment_keys,duration_seconds')
    .eq('id', args.id)
    .eq('physician_id', args.physicianId)
    .maybeSingle();
  if (error) return { data: null, error: { message: error.message } };
  if (!data) return { data: null, error: null };
  const row = data as { id: string; segment_keys: string[]; duration_seconds: number };
  return { data: { id: row.id, segmentKeys: row.segment_keys, durationSeconds: row.duration_seconds }, error: null };
}

/**
 * Reserve an immutable position before PUT, then confirm size/checksum on the
 * server. Lost reserve/PUT/complete acknowledgements all reuse that position.
 */
export async function flushSegment(args: {
  recordingId: string;
  chunks: Int16Array[];
  priorKeys: string[];
  durationSeconds: number;
}): Promise<Result<{ key: string; keys: string[] }>> {
  try {
    let uploaded = uploadedBatches.get(args.chunks);
    const priorKeys = JSON.stringify(args.priorKeys);
    if (uploaded && (uploaded.recordingId !== args.recordingId || uploaded.priorKeys !== priorKeys ||
      uploaded.durationSeconds !== args.durationSeconds)) {
      return { data: null, error: { message: 'The recovery batch belongs to a different recording position.' } };
    }
    if (!uploaded) {
      const blob = encodeWav(args.chunks);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
      uploaded = { recordingId: args.recordingId, priorKeys, durationSeconds: args.durationSeconds, blob,
        sha256: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''), putConfirmed: false };
      uploadedBatches.set(args.chunks, uploaded);
    }
    if (!uploaded.putConfirmed) {
      const reserved = await apiPost<UploadReceipt>('/scribe/recordings/reserve', {
        recordingId: args.recordingId, priorKeys: args.priorKeys, sha256: uploaded.sha256,
        byteSize: uploaded.blob.size, durationSeconds: Math.round(args.durationSeconds),
      });
      if (reserved.error || !reserved.data) return { data: null, error: { message: reserved.error?.message ?? 'Audio reservation was not confirmed.' } };
      if (reserved.data.verified) {
        uploadedBatches.delete(args.chunks);
        return { data: { key: reserved.data.key, keys: reserved.data.keys }, error: null };
      }
      if (!reserved.data.url || !reserved.data.headers) return { data: null, error: { message: 'Audio upload could not be prepared.' } };
      uploaded.uploadId = reserved.data.uploadId;
      const response = await fetch(reserved.data.url, { method: 'PUT', headers: reserved.data.headers, body: uploaded.blob, credentials: 'omit', redirect: 'error' });
      // 412 can be the same immutable upload whose acknowledgement was lost.
      // The server must still verify it. A 409 is not success; retry explicitly.
      if (!response.ok && response.status !== 412) return { data: null, error: { message: 'Audio upload was not confirmed. Retry the recovery save.' } };
      uploaded.putConfirmed = true;
    }
    const confirmed = await apiPost<UploadReceipt>('/scribe/recordings/complete', { recordingId: args.recordingId, uploadId: uploaded.uploadId });
    if (confirmed.error || !confirmed.data?.verified) {
      if (confirmed.error?.status === 409) uploaded.putConfirmed = false;
      return { data: null, error: { message: confirmed.error?.message ?? 'Audio completion was not confirmed.' } };
    }
    uploadedBatches.delete(args.chunks);
    return { data: { key: confirmed.data.key, keys: confirmed.data.keys }, error: null };
  } catch {
    return { data: null, error: { message: 'The recovery segment could not be saved.' } };
  }
}

/** This clinician's recordings that were never closed. */
export async function fetchOpenRecordings(physicianId: string): Promise<Result<OpenRecording[]>> {
  const { data, error } = await supabase
    .from('encounter_recordings')
    .select('id, patient_id, appointment_id, segment_keys, duration_seconds, status, started_at, updated_at')
    .eq('physician_id', physicianId)
    .eq('status', 'recording')
    .order('updated_at', { ascending: false });
  if (error) return { data: null, error: { message: error.message } };
  return { data: (data ?? []) as OpenRecording[], error: null };
}

/**
 * Recordings the server has already claimed that still hold audio.
 *
 * Attaching claims a recording in the same transaction as the note, so a lost
 * acknowledgement or a tab closed mid-cleanup leaves the row claimed with its
 * segments still in storage — and nothing else looks at a claimed row. This
 * finds them so the audio can be removed like any other claimed recording.
 */
export async function fetchClaimedWithAudio(physicianId: string): Promise<Result<OpenRecording[]>> {
  const { data, error } = await supabase
    .from('encounter_recordings')
    .select('id, patient_id, appointment_id, segment_keys, duration_seconds, status, started_at, updated_at')
    .eq('physician_id', physicianId)
    .eq('status', 'claimed');
  if (error) return { data: null, error: { message: error.message } };
  return { data: ((data ?? []) as OpenRecording[]).filter(row => row.status === 'claimed' && row.segment_keys.length > 0), error: null };
}

/**
 * Close through the server, never by deleting a client-snapshotted list.
 * Confirmed closure prevents new uploads. A cleanup receipt survives until
 * outstanding upload URLs expire and a final server deletion is confirmed.
 */
export async function closeRecording(args: {
  recordingId: string;
  status: 'claimed' | 'discarded';
  segmentKeys: string[];
}): Promise<Result<true>> {
  const { data, error } = await apiPost<{ closed: boolean }>('/scribe/recordings/close', { recordingId: args.recordingId, status: args.status });
  if (error || !data?.closed) return { data: null, error: { message: error?.message ?? 'Recording closure was not confirmed.' } };
  return { data: true, error: null };
}

/** Fetches one segment's audio back for transcription. */
export async function fetchSegment(key: string): Promise<Result<Blob>> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(key, 300);
  if (error || !data?.signedUrl) {
    return { data: null, error: { message: error?.message ?? 'Could not read the segment' } };
  }
  const response = await fetch(data.signedUrl);
  if (!response.ok) {
    return { data: null, error: { message: `Segment download failed (${response.status})` } };
  }
  return { data: await response.blob(), error: null };
}

/**
 * Rebuilds the transcript of a recording that outlived its tab.
 *
 * Segment by segment, in the order they were spoken, stopping at the first
 * failure. A partial transcript presented as a whole one is worse than an
 * error: the clinician would review a note built from half the encounter with
 * nothing on screen saying so.
 *
 * A segment the service answers for with no words is different from one it
 * failed on. Thirty quiet seconds — a patient undressing behind a curtain — is
 * a real part of a consultation, and failing the whole recording over it threw
 * away every segment that did have speech. It is skipped and named, so the
 * clinician is told exactly which part had nothing rather than left to assume.
 */
export async function transcribeRecording(args: {
  recordingId: string;
  segmentKeys: string[];
  startIndex?: number;
  patientId: string | null;
  language?: string | null;
}): Promise<Result<string> & { skipped: number[] }> {
  if (!args.segmentKeys.length) return { data: null, error: { message: 'The recording has no audio segments.' }, skipped: [] };
  // Reconcile the FULL immutable snapshot before skipping already-transcribed
  // segments. An unfinished tail must not be hidden by a partial transcript.
  try {
    const checked = await apiPost<{ verified: boolean; keys: string[] }>('/scribe/recordings/reconcile', {
      recordingId: args.recordingId, patientId: args.patientId, expectedKeys: args.segmentKeys,
    });
    if (checked.error || !checked.data?.verified || JSON.stringify(checked.data.keys) !== JSON.stringify(args.segmentKeys)) {
      return { data: null, error: { message: checked.error?.message ?? 'Recording contents could not be verified.' }, skipped: [] };
    }
  } catch { return { data: null, error: { message: 'Recording recovery could not be confirmed.' }, skipped: [] }; }
  const start = args.startIndex ?? 0;
  if (!Number.isInteger(start) || start < 0 || start >= args.segmentKeys.length) return { data: null, error: { message: 'No new complete audio segments are available.' }, skipped: [] };
  const keys = args.segmentKeys.slice(start);
  const pieces: string[] = [];
  const skipped: number[] = [];
  for (let i = 0; i < keys.length; i++) {
    try {
      const segment = await fetchSegment(keys[i]);
      if (segment.error || !segment.data) {
        return {
          data: null,
          error: {
            message: `${segment.error?.message ?? 'Segment missing'} (part ${i + 1} of ${keys.length})`,
          },
          skipped: [],
        };
      }
      const { data, error } = await transcribeAudio(
        segment.data,
        `recovered-${i + 1}.wav`,
        args.patientId,
        args.language ?? null,
        true,
      );
      if (error) {
        return {
          data: null,
          error: { message: `${error.message} (part ${i + 1} of ${keys.length})` },
          skipped: [],
        };
      }
      if (!data?.text?.trim()) { skipped.push(i + 1); continue; }
      pieces.push(data.text.trim());
    } catch {
      return { data: null, error: { message: `Recording recovery failed (part ${i + 1} of ${keys.length})` }, skipped: [] };
    }
  }
  if (!pieces.length) return { data: null, error: { message: 'No speech was returned' }, skipped: [] };
  return { data: pieces.join(' ').trim(), error: null, skipped };
}
