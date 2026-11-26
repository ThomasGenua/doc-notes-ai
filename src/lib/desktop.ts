export interface RecoverySegment {
  id: string; recordingId: string; patientId: string; sequence: number;
  /** Missing only on pre-binding development recordings; never auto-import those. */
  visitId?: string; appointmentId?: string | null;
  durationSeconds: number; size: number; createdAt: number; expiresAt: number;
}
export type FieldResultReason = 'inserted' | 'unconfirmed' | 'cancelled' | 'expired' | 'unavailable' | 'target-refused';
export interface DesktopBridge {
  version: 1;
  capabilities(): Promise<{ apiOrigin: string; platform: string; development: boolean; systemAudio: boolean; offlineRecovery: boolean; automaticUpdates: boolean;fieldDictation?:boolean }>;
  armField?(input:{id:string;patientId:string;text:string;reviewed:true}):Promise<boolean>;
  cancelField?(id:string):Promise<void>;
  onFieldResult?(cb:(result:{id:string;reason:FieldResultReason})=>void):()=>void;
  bindSession(token: string): Promise<{ userId: string }>;
  lock(): Promise<void>;
  openCall?(url: string): Promise<boolean>;
  putRecovery(input: Pick<RecoverySegment, 'id' | 'recordingId' | 'patientId' | 'visitId' | 'appointmentId' | 'sequence' | 'durationSeconds'> & { ownerId: string; bytes: Uint8Array }): Promise<{ id: string; expiresAt: number }>;
  listRecovery(): Promise<RecoverySegment[]>;
  readRecovery(id: string): Promise<RecoverySegment & { bytes: Uint8Array }>;
  removeRecovery(id: string): Promise<void>;
  recordingState(active: boolean): Promise<void>;
  onShortcut(callback: () => void): () => void;
  onLock(callback: () => void): () => void;
  onRecoveryError(callback: () => void): () => void;
}
declare global { interface Window { gptdocDesktop?: DesktopBridge } }
export const desktopBridge = () => typeof window !== 'undefined' ? window.gptdocDesktop : undefined;

/** One writer per encounter. Immutable retries keep the same IDs even if a
 * multi-part write is interrupted. Acknowledgement means local, NOT uploaded. */
export class DesktopRecoveryWriter {
  readonly recordingId = crypto.randomUUID();
  private sequence = 0;
  private batches = new WeakMap<Int16Array[], Parameters<DesktopBridge['putRecovery']>[0][]>();
  constructor(readonly ownerId: string, readonly patientId: string, private bridge: DesktopBridge, readonly visitId: string, readonly appointmentId: string | null) {}
  async write(chunks: Int16Array[]): Promise<void> {
    let batch = this.batches.get(chunks);
    if (!batch) {
      const count = chunks.reduce((n, chunk) => n + chunk.length, 0);
      const pcm = new Int16Array(count); let offset = 0;
      for (const chunk of chunks) { pcm.set(chunk, offset); offset += chunk.length; }
      batch = [];
      for (let start = 0; start < count; start += 16000 * 60) {
        const part = pcm.subarray(start, start + 16000 * 60);
        const bytes = new Uint8Array(part.length * 2); const view = new DataView(bytes.buffer);
        part.forEach((sample, i) => view.setInt16(i * 2, sample, true));
        batch.push({ id: crypto.randomUUID(), ownerId: this.ownerId, recordingId: this.recordingId, patientId: this.patientId,
          visitId: this.visitId, appointmentId: this.appointmentId,
          sequence: this.sequence++, durationSeconds: part.length / 16000, bytes });
      }
      this.batches.set(chunks, batch);
    }
    for (const part of batch) await this.bridge.putRecovery(part);
  }
}

export function orderedRecovery(rows: RecoverySegment[], patientId: string): RecoverySegment[] {
  const sorted = [...rows].sort((a, b) => a.sequence - b.sequence);
  if (!sorted.length || sorted.some((row, i) => row.patientId !== patientId || row.recordingId !== sorted[0].recordingId || row.visitId !== sorted[0].visitId || row.appointmentId !== sorted[0].appointmentId || row.sequence !== i)) {
    throw new Error('This recovery has missing parts or a patient mismatch. It cannot be presented as a complete recording.');
  }
  return sorted;
}

export function recoveryPcm(bytes: Uint8Array): Int16Array {
  if (!bytes.byteLength || bytes.byteLength % 2) throw new Error('Invalid recovery audio');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Int16Array.from({ length: bytes.byteLength / 2 }, (_, i) => view.getInt16(i * 2, true));
}
