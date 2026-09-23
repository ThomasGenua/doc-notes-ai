import { useEffect, useRef } from 'react';
import { useActiveReviewClock } from './useActiveReviewClock';
import {
  closeReviewSession,
  closeReviewSessionKeepalive,
  closeStaleReviewSessions,
  heartbeatReviewSession,
  openReviewSession,
} from '@/lib/reviewSession';

/**
 * Layers server-side persistence onto `useActiveReviewClock`'s in-memory
 * clock: a `note_review_sessions` row is opened for the life of one note
 * visit, heartbeated while it stays open, and closed on the way out — so the
 * clock's own return shape (`{ activity, read }`) reaches the DOM listeners
 * unchanged, and the persistence lives entirely in this hook.
 *
 * `enabled` gates persistence only, not the clock itself: for a brand-new,
 * unsaved note (`noteId` still null) or a locked one, this behaves exactly
 * like the bare clock always has — in-memory only, no server writes. Review
 * time, as measured here, is pre-sign review of an existing note; a signed
 * note is immutable and first-draft composition is a different question.
 */
const HEARTBEAT_MS = 20_000;
const EAGER_FLUSH_MIN_GAP_MS = 5_000;

export function useReviewSessionSync(opts: { userId: string | null; noteId: string | null; enabled: boolean }) {
  const identity = `${opts.userId ?? ''}:${opts.noteId ?? 'new'}`;
  const clock = useActiveReviewClock(identity);
  const sessionIdRef = useRef<string | null>(null);
  const lastEagerFlushRef = useRef(0);

  useEffect(() => {
    if (!opts.enabled || !opts.userId || !opts.noteId) return;
    let cancelled = false;
    const sessionId = crypto.randomUUID();
    const userId = opts.userId;
    const noteId = opts.noteId;
    sessionIdRef.current = sessionId;

    void openReviewSession(sessionId, userId, noteId)
      .then(() => {
        // Tidies up this physician's sessions abandoned by an earlier crash
        // or killed tab. Opportunistic: it runs on every visit, not just
        // this note's, and a failure here costs nothing but a delayed purge.
        if (!cancelled) void closeStaleReviewSessions().catch(() => undefined);
      })
      .catch(() => undefined);

    const flushHeartbeat = () => {
      if (cancelled) return;
      void heartbeatReviewSession(sessionId, clock.read()).catch(() => undefined);
    };
    const interval = setInterval(flushHeartbeat, HEARTBEAT_MS);
    // `pause` (blur/visibilitychange) is exactly when the tab might disappear
    // next, so `last_heartbeat_at` should be as fresh as possible right then.
    window.addEventListener('blur', flushHeartbeat);
    document.addEventListener('visibilitychange', flushHeartbeat);

    const onPagehide = () => closeReviewSessionKeepalive(sessionId, clock.read());
    window.addEventListener('pagehide', onPagehide);

    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener('blur', flushHeartbeat);
      document.removeEventListener('visibilitychange', flushHeartbeat);
      window.removeEventListener('pagehide', onPagehide);
      // An ordinary unmount (SPA navigation away, not a page teardown): a
      // normal awaited call is fine here, the page is not going anywhere.
      void closeReviewSession(sessionId, 'unmount', clock.read()).catch(() => undefined);
      sessionIdRef.current = null;
    };
    // Re-open exactly when the clock itself re-inits: a new user/note identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts.enabled, opts.userId, opts.noteId]);

  return {
    activity: () => {
      clock.activity();
      if (!opts.enabled || !sessionIdRef.current) return;
      // Keeps the stored active_ms from lagging far behind a burst of
      // activity without writing on every keystroke.
      const now = Date.now();
      if (now - lastEagerFlushRef.current < EAGER_FLUSH_MIN_GAP_MS) return;
      lastEagerFlushRef.current = now;
      void heartbeatReviewSession(sessionIdRef.current, clock.read()).catch(() => undefined);
    },
    read: clock.read,
    /** Closes this visit's session with `close_reason: 'approved'`, before the sign write. */
    closeForApproval: async () => {
      if (sessionIdRef.current) await closeReviewSession(sessionIdRef.current, 'approved', clock.read()).catch(() => undefined);
    },
  };
}
