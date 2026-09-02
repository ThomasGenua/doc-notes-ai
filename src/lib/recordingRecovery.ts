/**
 * Deciding what to flush, and what an unfinished recording is.
 *
 * Encounter audio lived in two useRefs inside `useVoiceDictation`. That is
 * enough to retry a transcription the network refused, which is what it was
 * built for, and nothing at all if the tab closes. The audio was uploaded only
 * when the note was attached, so every minute before that had no durable copy.
 *
 * A recording is the one artefact this product cannot reproduce. The draft can
 * be rewritten from the transcript, the transcript regenerated from the audio;
 * the audio has no upstream, because the patient has gone home.
 *
 * The rules here are separated from the recorder because the recorder is
 * MediaStream, AudioContext and ScriptProcessorNode — none of which a unit
 * test can hold still. What is testable is when a flush is due, where its
 * bytes go, and whether a row found on the next page load is worth offering
 * back to a clinician.
 */
import { BYTES_PER_SECOND } from './audio';

/**
 * How much unflushed audio may accumulate before it is written.
 *
 * The cost of a crash is whatever has not been flushed yet, so smaller is
 * safer. It is also an upload every interval for the whole encounter, so
 * smaller is more requests and more objects. Thirty seconds is the most a
 * clinician would have to repeat from memory, and for a fifteen-minute visit
 * it is thirty objects rather than one.
 */
export const FLUSH_SECONDS = 30;

/**
 * An unfinished recording stops being offered after this long.
 *
 * Long enough to survive a crash, a reboot and a night; short enough that a
 * clinician is not asked on Monday about Friday's abandoned tap of the
 * microphone. Recordings older than this are left for the retention purge.
 */
export const RECOVERY_WINDOW_HOURS = 36;

export interface OpenRecording {
  id: string;
  patient_id: string | null;
  appointment_id: string | null;
  segment_keys: string[];
  duration_seconds: number;
  status: string;
  started_at: string;
  updated_at: string;
}

/** Bytes of Int16 PCM held across these chunks. */
export function pendingBytes(chunks: Int16Array[]): number {
  let total = 0;
  for (const chunk of chunks) total += chunk.length * 2;
  return total;
}

/** Seconds of audio held across these chunks. */
export function pendingSeconds(chunks: Int16Array[]): number {
  return pendingBytes(chunks) / BYTES_PER_SECOND;
}

/**
 * Whether the buffer is due to be written.
 *
 * `stopping` forces the last partial segment out. Without it the final
 * seconds of every encounter — often the plan, which is the part that matters
 * most — would be the one stretch that was never durable.
 */
export function shouldFlush(chunks: Int16Array[], stopping = false): boolean {
  if (chunks.length === 0) return false;
  if (stopping) return true;
  return pendingSeconds(chunks) >= FLUSH_SECONDS;
}

/**
 * Whether a row found on the next page load is worth offering back.
 *
 * A row with no segments is a microphone that was opened and closed — there is
 * nothing to recover, and offering it teaches the clinician to dismiss the
 * prompt without reading it.
 */
export function isRecoverable(row: OpenRecording, now = new Date()): boolean {
  if (row.status !== 'recording') return false;
  if (row.segment_keys.length < 1) return false;
  const age = now.getTime() - Date.parse(row.updated_at);
  if (!Number.isFinite(age) || age < 0) return false;
  return age <= RECOVERY_WINDOW_HOURS * 60 * 60 * 1000;
}

/**
 * The most recent recoverable recording for this encounter's patient.
 *
 * The patient filter is not a convenience. A clinician bound to one patient
 * who is offered another patient's abandoned recording, and takes it, drops
 * that patient's words into this encounter's transcript — and the note is
 * filed here. That is the wrong-patient hazard the scribe's binding exists to
 * close, arriving through the back door.
 *
 * An unbound session is offered nothing: with no patient there is nothing to
 * match against, and guessing is the failure above. Those recordings are still
 * reachable by opening the visit they belong to, which is where the end-of-day
 * queue points anyway.
 */
export function pickRecoverable(
  rows: OpenRecording[],
  patientId: string | null,
  now = new Date(),
): OpenRecording | null {
  if (!patientId) return null;
  const open = rows
    .filter((row) => row.patient_id === patientId && isRecoverable(row, now))
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  return open[0] ?? null;
}

/**
 * How long the recording ran, for the prompt.
 *
 * Deliberately coarse. The number is there to help a clinician recognise which
 * encounter this was, and a duration to the second implies a precision the
 * flush interval does not have.
 */
export function describeDuration(seconds: number): string {
  if (seconds < 60) return 'under a minute';
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? 'about a minute' : `about ${minutes} minutes`;
}
