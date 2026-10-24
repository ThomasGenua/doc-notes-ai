import { apiPatch } from '@/lib/api/client';
import { supabase } from '@/integrations/supabase/client';
import { reviewDeviceId } from '@/lib/reviewDeviceId';
import { mergeReviewSessions, type ReviewSessionSpan } from '@/lib/reviewBurden';

/**
 * The server side of one review session (server/migrations/0016_note_review_
 * sessions.sql): opened once per note visit, heartbeated while it stays open,
 * closed on the way out. See useReviewSessionSync for the client lifecycle
 * that calls these, and mergeReviewSessions for how several sessions' rows
 * become one deduplicated total.
 */

export type CloseReason = 'unmount' | 'beforeunload' | 'approved' | 'timeout';

interface ReviewSessionRow {
  id: string;
  opened_at: string;
  last_heartbeat_at: string;
  closed_at: string | null;
  active_ms: number;
  device_id: string;
}

/**
 * Opens a session row. Idempotent: a retry that races the first attempt (a
 * dropped response, a duplicate call) hits the same client-minted primary key
 * and comes back as a 23505 unique-violation, which is exactly the outcome an
 * already-open session should have -- so it is treated as success, not an
 * error the clinician ever sees.
 */
export async function openReviewSession(sessionId: string, physicianId: string, noteId: string): Promise<void> {
  const deviceId = reviewDeviceId();
  const { error } = await supabase.from('note_review_sessions').insert({
    id: sessionId,
    physician_id: physicianId,
    note_id: noteId,
    // A device id that could not be read (storage blocked) still needs a
    // value for this NOT NULL column; a fresh, unshared uuid means this
    // session is correctly never grouped with another (see
    // mergeReviewSessions's `deviceId: null` handling on the read side).
    device_id: deviceId ?? crypto.randomUUID(),
  });
  if (error && error.code !== '23505') throw new Error(error.message);
}

/** Fire-and-forget by design: a heartbeat failing must never block review. */
export async function heartbeatReviewSession(sessionId: string, activeMs: number): Promise<void> {
  await supabase
    .from('note_review_sessions')
    .update({ last_heartbeat_at: new Date().toISOString(), active_ms: Math.round(activeMs) })
    .eq('id', sessionId);
}

export async function closeReviewSession(sessionId: string, reason: CloseReason, activeMs: number): Promise<void> {
  await supabase
    .from('note_review_sessions')
    .update({ closed_at: new Date().toISOString(), close_reason: reason, active_ms: Math.round(activeMs) })
    .eq('id', sessionId);
}

/**
 * The `pagehide` close: the tab may be gone before an ordinary async call
 * resolves, so this fires the request with `keepalive: true` and does not
 * await it. `pagehide` (not `beforeunload`) because it fires on bfcache
 * eviction and on an ordinary reload/close alike, and does not block the
 * bfcache the way `beforeunload` can.
 */
export function closeReviewSessionKeepalive(sessionId: string, activeMs: number): void {
  void apiPatch(
    `/data/note_review_sessions?id=eq.${sessionId}`,
    { closed_at: new Date().toISOString(), close_reason: 'beforeunload', active_ms: Math.round(activeMs) },
    { keepalive: true },
  );
}

/** Closes this physician's own sessions abandoned without a clean close. Best-effort. */
export async function closeStaleReviewSessions(): Promise<void> {
  await supabase.rpc('close_stale_review_sessions', {});
}

/**
 * Reads every review session recorded for this note (RLS scopes to the
 * caller's own rows) and merges them into one deduplicated total, for
 * `note_approved`'s `duration_ms` and the "reviewed for Xm across N visits"
 * summary shown before signing.
 *
 * NULL means the read failed, not that no time was spent. It used to return a
 * total of 0 for a failed read, which the sign dialog showed as a real minute
 * of review and approval recorded as 0 ms. Callers say "not available" and
 * fall back to this visit's own clock.
 */
export async function fetchAndMergeReviewSessions(noteId: string): Promise<{ totalActiveMs: number; sessionCount: number } | null> {
  const { data, error } = await supabase
    .from('note_review_sessions')
    .select('id, opened_at, last_heartbeat_at, closed_at, active_ms, device_id')
    .eq('note_id', noteId);
  if (error || !data) return null;

  const spans: ReviewSessionSpan[] = (data as unknown as ReviewSessionRow[]).map((row) => ({
    deviceId: row.device_id,
    openedAt: new Date(row.opened_at).getTime(),
    effectiveEnd: new Date(row.closed_at ?? row.last_heartbeat_at).getTime(),
    activeMs: row.active_ms,
  }));
  return mergeReviewSessions(spans);
}
