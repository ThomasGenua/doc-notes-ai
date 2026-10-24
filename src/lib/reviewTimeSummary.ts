/**
 * A clinician's own review time, from the note_approved events the sign step
 * records (pilot_metric_events.duration_ms: active, idle-excluded review time
 * merged across every visit to the note; see docs/review-effort.md).
 *
 * What it can say is how long reviewing took. It cannot say how long the note
 * would have taken without the scribe, so it never claims time saved.
 */

export interface ApprovalEvent {
  note_id: string | null;
  duration_ms: number | null;
  created_at: string;
}

export interface ReviewTimeSummary {
  /** Notes signed in the window, each counted once. */
  signed: number;
  /** How many of them carry a recorded review time. */
  measured: number;
  /** Median recorded review time, or null when none was recorded. */
  medianMs: number | null;
  /** Sum of the recorded review times. */
  totalMs: number;
}

export const REVIEW_SUMMARY_DAYS = 7;

export function summarizeReviewTime(events: readonly ApprovalEvent[]): ReviewTimeSummary {
  // A metric is recorded fire-and-forget; a retried write must not count a
  // note twice. The latest event for a note stands.
  const byNote = new Map<string, ApprovalEvent>();
  const unkeyed: ApprovalEvent[] = [];
  for (const event of events) {
    if (!event.note_id) { unkeyed.push(event); continue; }
    const seen = byNote.get(event.note_id);
    if (!seen || seen.created_at < event.created_at) byNote.set(event.note_id, event);
  }
  const notes = [...byNote.values(), ...unkeyed];
  const durations = notes
    .map((event) => event.duration_ms)
    .filter((ms): ms is number => typeof ms === 'number' && Number.isFinite(ms) && ms >= 0)
    .sort((a, b) => a - b);
  const middle = Math.floor(durations.length / 2);
  const medianMs = durations.length === 0
    ? null
    : durations.length % 2 === 1 ? durations[middle]! : (durations[middle - 1]! + durations[middle]!) / 2;
  return {
    signed: notes.length,
    measured: durations.length,
    medianMs,
    totalMs: durations.reduce((sum, ms) => sum + ms, 0),
  };
}

/** Whole minutes, or null for under a minute, which is said in words rather than rounded up. */
export function wholeMinutes(ms: number): number | null {
  return ms < 60_000 ? null : Math.round(ms / 60_000);
}
