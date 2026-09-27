/**
 * Getting encounter audio out of the tab it was captured in.
 *
 * Every function here is checked and reports its own failure. A flush that
 * fails silently is worse than no flush at all: the clinician keeps recording
 * believing the audio is safe, and finds out it was not only when they need it.
 */
import { supabase } from '@/integrations/supabase/client';
import { transcribeAudio } from './api/client';
import { encodeWav } from './audio';
import type { OpenRecording } from './recordingRecovery';

const BUCKET = 'patient-documents';

// The queue retries the SAME immutable batch. If bytes landed but the row
// update failed (or its acknowledgement was lost), retry that pointer write,
// not a second object upload. Memory only: reload reconciliation still needs a
// server-side upload ledger; this cache makes no crash-durability claim.
const uploadedBatches = new WeakMap<Int16Array[], {
  recordingId: string;
  key: string;
  priorKeys: string;
  durationSeconds: number;
}>();

export interface RecordingHandle {
  id: string;
  segmentKeys: string[];
  durationSeconds: number;
}

type Result<T> = { data: T | null; error: { message: string } | null };

/** Opens a recording so the segments have somewhere to belong. */
export async function openRecording(args: {
  physicianId: string;
  patientId: string | null;
  appointmentId?: string | null;
}): Promise<Result<RecordingHandle>> {
  const { data, error } = await supabase
    .from('encounter_recordings')
    .insert({
      physician_id: args.physicianId,
      patient_id: args.patientId,
      appointment_id: args.appointmentId ?? null,
    })
    .select('id')
    .single();
  if (error || !data) {
    return { data: null, error: { message: error?.message ?? 'Could not open the recording' } };
  }
  return { data: { id: (data as { id: string }).id, segmentKeys: [], durationSeconds: 0 }, error: null };
}

/**
 * Writes one segment and records where it landed.
 *
 * The key is whatever storage returns, never what was asked for: the upload
 * route mints its own. Storing the requested path would name an object that
 * does not exist, and the failure would only appear at recovery time, which is
 * the one moment it must not.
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
      const upload = await supabase.storage.from(BUCKET)
        .upload(`encounter-audio/${args.recordingId}.wav`, encodeWav(args.chunks), { contentType: 'audio/wav' });
      if (upload.error || !upload.data?.path) {
        return { data: null, error: { message: upload.error?.message ?? 'Segment upload failed' } };
      }
      uploaded = { recordingId: args.recordingId, key: upload.data.path, priorKeys, durationSeconds: args.durationSeconds };
      uploadedBatches.set(args.chunks, uploaded);
    }
    const keys = [...args.priorKeys, uploaded.key];
    const { error } = await supabase.from('encounter_recordings').update({
      segment_keys: keys,
      duration_seconds: Math.round(args.durationSeconds),
      updated_at: new Date().toISOString(),
    }).eq('id', args.recordingId);
    if (error) return { data: null, error: { message: error.message } };
    uploadedBatches.delete(args.chunks);
    return { data: { key: uploaded.key, keys }, error: null };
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
 * Closes a recording, and removes its audio.
 *
 * The retention purge follows `patient_notes.audio_path`, which these segments
 * never had — so nothing else would ever collect them. Deleting on the way out
 * is what keeps an abandoned encounter from leaving consultation audio in
 * storage indefinitely.
 */
export async function closeRecording(args: {
  recordingId: string;
  status: 'claimed' | 'discarded';
  segmentKeys: string[];
}): Promise<Result<true>> {
  if (args.segmentKeys.length > 0) {
    const { error } = await supabase.storage.from(BUCKET).remove(args.segmentKeys);
    if (error) {
      // Reported rather than swallowed: audio left behind is a retention
      // problem, and the row must stay open so a later pass can try again.
      return { data: null, error: { message: error.message } };
    }
  }
  const { error } = await supabase
    .from('encounter_recordings')
    .update({ status: args.status, segment_keys: [], updated_at: new Date().toISOString() })
    .eq('id', args.recordingId);
  if (error) return { data: null, error: { message: error.message } };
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
 */
export async function transcribeRecording(args: {
  segmentKeys: string[];
  patientId: string | null;
  language?: string | null;
}): Promise<Result<string>> {
  if (!args.segmentKeys.length) return { data: null, error: { message: 'The recording has no audio segments.' } };
  const pieces: string[] = [];
  for (let i = 0; i < args.segmentKeys.length; i++) {
    try {
      const segment = await fetchSegment(args.segmentKeys[i]);
      if (segment.error || !segment.data) {
        return {
          data: null,
          error: {
            message: `${segment.error?.message ?? 'Segment missing'} (part ${i + 1} of ${args.segmentKeys.length})`,
          },
        };
      }
      const { data, error } = await transcribeAudio(
        segment.data,
        `recovered-${i + 1}.wav`,
        args.patientId,
        args.language ?? null,
        true,
      );
      if (error || !data?.text?.trim()) {
        return {
          data: null,
          error: { message: `${error?.message ?? 'No speech was returned'} (part ${i + 1} of ${args.segmentKeys.length})` },
        };
      }
      pieces.push(data.text.trim());
    } catch {
      return { data: null, error: { message: `Recording recovery failed (part ${i + 1} of ${args.segmentKeys.length})` } };
    }
  }
  return { data: pieces.join(' ').trim(), error: null };
}
