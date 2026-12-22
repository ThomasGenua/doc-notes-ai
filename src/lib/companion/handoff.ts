/**
 * Handoff from the phone's encrypted offline queue to the desktop review path.
 *
 * There is deliberately no second upload protocol. Queued PCM is committed with
 * the same calls the desktop recorder already uses:
 *
 *   openRecording -> /scribe/recordings/reserve -> PUT -> /complete
 *                 -> /scribe/recordings/reconcile
 *
 * `reconcile` is the existing commit step: it verifies every segment and is
 * idempotent, so pressing "send to desktop review" twice cannot create a second
 * recording or a second set of segments. The deterministic row id is derived
 * from the encounter id, so a reload repeats the same row rather than opening a
 * new one. The desktop's existing open-recording recovery prompt then offers
 * the audio for transcription and review.
 */
import { apiPost } from '@/lib/api/client';
import { findRecording, flushSegment, openRecording } from '@/lib/recordingStore';
import type { CompanionOfflineQueue } from './offlineQueue';

export interface HandoffResult {
  recordingId: string;
  uploaded: number;
  verified: true;
}

const UUID_NAMESPACE = 'gptdoc-companion-recording-v1:';

/** A stable UUID derived from the encounter id. Not PHI and not a secret. */
export async function recordingIdFor(encounterId: string): Promise<string> {
  if (!encounterId) throw new Error('An encounter id is required for handoff.');
  if (!globalThis.crypto?.subtle) throw new Error('This browser cannot derive the recording reference.');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(UUID_NAMESPACE + encounterId)));
  const bytes = digest.slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function sendQueuedAudioToReview(args: {
  queue: CompanionOfflineQueue;
  pairingSecret: string;
  encounterId: string;
  physicianId: string;
  patientId: string;
}): Promise<HandoffResult> {
  const { queue, encounterId, physicianId, patientId } = args;
  if (!queue.ready) await queue.unlock(args.pairingSecret);

  const recordingId = await recordingIdFor(encounterId);
  const usage = await queue.usage(encounterId);
  // Do not open an empty recording row just to answer "was anything sent?".
  // An empty row would surface in the end-of-day open-recording check.
  const opened = usage.chunkCount
    ? await openRecording({ id: recordingId, physicianId, patientId, appointmentId: null })
    : await findRecording({ id: recordingId, physicianId });
  if (opened.error) throw new Error(opened.error.message);
  if (!opened.data) throw new Error('No buffered audio is waiting for desktop review.');
  if (!usage.chunkCount && !opened.data.segmentKeys.length) throw new Error('No buffered audio is waiting for desktop review.');

  let segmentKeys = opened.data.segmentKeys;
  let durationSeconds = opened.data.durationSeconds;
  const uploaded = await queue.drain(encounterId, async chunk => {
    const nextDuration = durationSeconds + Math.max(0, Math.round(chunk.durationMs / 1000));
    const flushed = await flushSegment({ recordingId, chunks: [chunk.pcm], priorKeys: segmentKeys, durationSeconds: nextDuration });
    if (flushed.error || !flushed.data) throw new Error(flushed.error?.message ?? 'A queued audio segment was not confirmed.');
    segmentKeys = flushed.data.keys;
    durationSeconds = nextDuration;
  });

  // The existing commit route. It is idempotent and refuses a missing segment;
  // a second handoff therefore returns the same verified recording.
  const checked = await apiPost<{ verified: boolean; keys: string[] }>('/scribe/recordings/reconcile', {
    recordingId, patientId, expectedKeys: segmentKeys,
  });
  if (checked.error || !checked.data?.verified || JSON.stringify(checked.data.keys) !== JSON.stringify(segmentKeys)) {
    throw new Error(checked.error?.message ?? 'The recording is not complete. The encrypted queue has been kept.');
  }

  // The queue is not wiped here. Every chunk that was sent has been removed
  // from it, and what is left arrived while this was uploading: clearing it
  // threw that audio away and then said everything had been sent.
  return { recordingId, uploaded, verified: true };
}
