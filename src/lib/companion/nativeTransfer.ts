import { apiPost } from '@/lib/api/client';
import { downsampleToInt16, TARGET_SAMPLE_RATE } from '@/lib/audio';
import { flushSegment } from '@/lib/recordingStore';

export interface TransferPatient {
  id: string;
  name: string;
  dob: string;
  identity: string;
}
export async function transferNativeAudio(
  captureId: string,
  encoded: string,
  patient: TransferPatient,
  active: () => boolean,
) {
  const current = () => {
    if (!active()) throw Error('The transfer screen changed. Reopen this recording to retry.');
  };
  if (!/^[0-9a-f-]{36}$/i.test(captureId) || encoded.length > 26 * 1024 * 1024)
    throw Error('Recording reference or size is unsupported.');
  const bytes = Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
  const context = new OfflineAudioContext(1, 1, TARGET_SAMPLE_RATE);
  const decoded = await context.decodeAudioData(bytes.buffer);
  if (decoded.numberOfChannels !== 1 || decoded.duration <= 0 || decoded.duration > 3660)
    throw Error('The recording must contain up to one hour of mono audio.');
  const pcm = decoded.getChannelData(0);
  const stride = TARGET_SAMPLE_RATE * 60;
  const segments = Math.ceil(pcm.length / stride);
  current();
  const start = await apiPost<{ verified: boolean }>('/clinical/connected/native-import/begin', {
    recordingId: captureId,
    patientId: patient.id,
    identity: patient.identity,
    sourceHash: hash,
    segments,
    consented: true,
  });
  if (start.error || !start.data)
    throw Error(start.error?.message ?? 'Could not bind the recording to this chart.');
  if (start.data.verified) return;
  let keys: string[] = [];
  for (let pos = 0; pos < pcm.length; pos += stride) {
    current();
    const end = Math.min(pcm.length, pos + stride);
    const r = await flushSegment({
      recordingId: captureId,
      priorKeys: keys,
      chunks: [downsampleToInt16(pcm.subarray(pos, end), TARGET_SAMPLE_RATE)],
      durationSeconds: Math.round(end / TARGET_SAMPLE_RATE),
    });
    if (r.error || !r.data) throw Error(r.error?.message ?? 'A segment could not be saved.');
    keys = keys.concat(r.data.key);
  }
  current();
  const receipt = await apiPost<{ verified: boolean; keys: string[] }>('/scribe/recordings/reconcile', {
    recordingId: captureId,
    patientId: patient.id,
    expectedKeys: keys,
  });
  if (!receipt.data?.verified || JSON.stringify(receipt.data.keys) !== JSON.stringify(keys))
    throw Error(receipt.error?.message ?? 'Transfer is waiting for verification.');
}
