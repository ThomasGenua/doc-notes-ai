import { pendingSeconds, shouldFlush } from './recordingRecovery';

type WriteSegment = (chunks: Int16Array[], seconds: number) => Promise<boolean>;

/**
 * One queue per capture buffer. A failed batch keeps its exact boundary while
 * newer samples accumulate behind it. A final flush joins any in-flight write
 * and drains its tail; it never treats "already uploading" as "finished".
 * This is an in-memory ordering guarantee, not server-side idempotency.
 */
export class RecordingFlushQueue {
  private acknowledged = 0;
  private forcedThrough = 0;
  private pending: { chunks: Int16Array[]; end: number } | null = null;
  private running: Promise<boolean> | null = null;
  private cancelled = false;
  failed = false;

  constructor(
    private readonly buffer: Int16Array[],
    private readonly write: WriteSegment,
    private readonly changed: () => void = () => {},
  ) {}

  get saving(): boolean { return this.running !== null; }

  // appendPcmChunks must not merge into arrays already handed to a writer,
  // including a failed batch that will be retried after capture resumes.
  get sealedChunks(): number {
    return Math.max(this.acknowledged, this.pending?.end ?? 0, this.forcedThrough);
  }

  cancel(): void { this.cancelled = true; }

  async flush(final = false): Promise<boolean> {
    if (this.cancelled) return false;
    const target = final ? this.buffer.length : 0;
    this.forcedThrough = Math.max(this.forcedThrough, target);
    if (!this.running) {
      // Defer the pump so even a synchronously throwing writer sees the
      // running guard installed before its catch/finally executes.
      this.running = Promise.resolve().then(() => this.drain()).finally(() => {
        this.running = null;
        if (!this.cancelled) this.changed();
      });
      this.changed();
    }
    const ok = await this.running;
    // Covers a final request arriving between drain's return and its finally.
    if (ok && !this.cancelled && this.acknowledged < target) return this.flush(true);
    return ok;
  }

  private async drain(): Promise<boolean> {
    while (!this.cancelled) {
      if (!this.pending) {
        const chunks = this.buffer.slice(this.acknowledged);
        if (!shouldFlush(chunks, this.forcedThrough > this.acknowledged)) return true;
        this.pending = { chunks, end: this.buffer.length };
      }
      const batch = this.pending;
      let ok = false;
      try { ok = await this.write(batch.chunks, pendingSeconds(batch.chunks)); }
      catch { /* A rejection retains the same batch as an explicit refusal. */ }
      if (this.cancelled) return false;
      if (!ok) {
        this.failed = true;
        return false; // No retry loop against a failed network/service.
      }
      this.acknowledged = batch.end;
      this.pending = null;
      this.failed = false;
    }
    return false;
  }
}
