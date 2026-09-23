-- One row per browser-tab visit to a note before it is signed.
--
-- server/src/lib/reviewBurden.ts's ActiveReviewClock already measures active,
-- idle-excluded review time -- but it lives in a component-scoped ref, so it
-- resets to zero on every remount. A clinician who reviews a note, is called
-- away, and comes back later (or on another device) has only the LAST visit's
-- time counted; everything before it is discarded. The column comment this
-- migration replaces said so outright: "active review milliseconds in the
-- final browser visit only... Not total lifetime editing time."
--
-- This table is what makes the total a real cross-visit, cross-device sum
-- instead of one visit's guess. It is deliberately its own table, not an
-- extension of pilot_metric_events: that table is append-only by design (no
-- UPDATE/DELETE policy, "a metric a clinician can edit after the fact is not
-- a measurement" -- server/src/authz/policies.ts), and a session needs the
-- opposite shape -- opened, heartbeated, and closed, sometimes by a timeout
-- because the tab never told anyone it left.
--
-- pilot_metric_events.duration_ms on note_approved is unchanged in shape --
-- still one integer -- but is now COMPUTED by merging this note's session
-- rows (src/lib/reviewBurden.ts mergeReviewSessions()) rather than read off
-- a single clock. duration_sessions, added below, records how many distinct
-- visits fed that number.

CREATE TABLE IF NOT EXISTS public.note_review_sessions (
  -- Client-minted (crypto.randomUUID()), one per NoteDetailView mount. This
  -- IS the idempotency key: a retried INSERT after a dropped response hits
  -- the same primary key and is treated as success (23505 = already open).
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- Deliberately not FK'd, matching pilot_metric_events.note_id: a session
  -- row must outlive a purged note, for the same reason that table's does.
  note_id uuid NOT NULL,
  -- A per-browser (not per-tab) correlation id, minted once and kept in
  -- localStorage (src/lib/reviewDeviceId.ts). Two tabs of the same browser
  -- share a device_id; two different physical machines do not. This is what
  -- lets mergeReviewSessions() sum same-device sessions safely (only one tab
  -- can hold document.hasFocus() at a time) while staying conservative
  -- across devices, where no such guarantee exists.
  device_id uuid NOT NULL,
  -- Server-stamped, never client-supplied: the merge's wall-clock boundaries
  -- have to be comparable across possibly-different devices, and trusting a
  -- client clock for them would let clock skew corrupt the merge. active_ms
  -- is a client-computed DURATION (a delta), which skew cannot corrupt the
  -- same way, so only the boundaries need server authority.
  opened_at timestamptz NOT NULL DEFAULT now(),
  last_heartbeat_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  close_reason text CHECK (close_reason IN ('unmount', 'beforeunload', 'approved', 'timeout')),
  -- Idle-excluded active milliseconds for THIS session only, self-reported by
  -- ActiveReviewClock.read(). A soft engagement metric, not tamper-proof: see
  -- docs/review-effort.md for why that is an accepted trade, not an oversight.
  active_ms integer NOT NULL DEFAULT 0 CHECK (active_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT note_review_sessions_close_pair CHECK ((closed_at IS NULL) = (close_reason IS NULL))
);

COMMENT ON TABLE public.note_review_sessions IS
  'One row per browser-tab visit to a note before it is signed. No clinical text: opened_at/heartbeat/active_ms/device_id/close_reason only. Cross-visit and cross-device totals are computed by merging these rows'' wall-clock spans (src/lib/reviewBurden.ts mergeReviewSessions()), never by summing active_ms directly across devices.';
COMMENT ON COLUMN public.note_review_sessions.active_ms IS
  'Idle-excluded active milliseconds for this one session, from ActiveReviewClock. Self-reported by the client; a soft engagement metric, not tamper-proof.';
COMMENT ON COLUMN public.note_review_sessions.device_id IS
  'Per-browser correlation id (localStorage-scoped, src/lib/reviewDeviceId.ts), shared by every tab of the same browser. Load-bearing for the dedup merge: same-device sessions are safely summed, cross-device sessions are only conservatively bounded.';

CREATE INDEX IF NOT EXISTS note_review_sessions_note_physician_idx
  ON public.note_review_sessions (note_id, physician_id, opened_at);
CREATE INDEX IF NOT EXISTS note_review_sessions_open_idx
  ON public.note_review_sessions (physician_id, last_heartbeat_at) WHERE closed_at IS NULL;

ALTER TABLE public.note_review_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Physicians see their own review sessions" ON public.note_review_sessions;
CREATE POLICY "Physicians see their own review sessions"
  ON public.note_review_sessions FOR SELECT TO authenticated USING (physician_id = auth.uid());
DROP POLICY IF EXISTS "Physicians open their own review sessions" ON public.note_review_sessions;
CREATE POLICY "Physicians open their own review sessions"
  ON public.note_review_sessions FOR INSERT TO authenticated WITH CHECK (physician_id = auth.uid());
DROP POLICY IF EXISTS "Physicians update their own review sessions" ON public.note_review_sessions;
CREATE POLICY "Physicians update their own review sessions"
  ON public.note_review_sessions FOR UPDATE TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());
-- No DELETE policy, deliberately: a review-time record a clinician can delete
-- is not a measurement, the same reasoning pilot_metric_events already
-- documents. Extended to UPDATE here (unlike that table) because a session
-- genuinely needs heartbeats and a close -- the trigger below is what keeps
-- an UPDATE from becoming a rewrite of what already happened.

-- Both roles, as 0011/0013/0014/0015 explain; no TRUNCATE, no GRANT ALL.
REVOKE ALL ON public.note_review_sessions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.note_review_sessions TO authenticated, service_role;

-- Pins identity and, once set, the closed state against rewrite. A race
-- between a late heartbeat and close_stale_review_sessions() closing the same
-- row is benign -- the heartbeat's UPDATE lands, this trigger silently keeps
-- the earlier close instead of erroring, and nothing surfaces to the
-- clinician about a race that changed nothing they can act on.
CREATE OR REPLACE FUNCTION public.pin_note_review_session_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  NEW.id := OLD.id;
  NEW.physician_id := OLD.physician_id;
  NEW.note_id := OLD.note_id;
  NEW.device_id := OLD.device_id;
  NEW.opened_at := OLD.opened_at;
  NEW.created_at := OLD.created_at;
  IF OLD.closed_at IS NOT NULL THEN
    NEW.closed_at := OLD.closed_at;
    NEW.close_reason := OLD.close_reason;
    NEW.active_ms := OLD.active_ms;
    NEW.last_heartbeat_at := OLD.last_heartbeat_at;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.pin_note_review_session_identity() FROM PUBLIC;

DROP TRIGGER IF EXISTS pin_note_review_session_identity_on_write ON public.note_review_sessions;
CREATE TRIGGER pin_note_review_session_identity_on_write
  BEFORE UPDATE ON public.note_review_sessions
  FOR EACH ROW EXECUTE FUNCTION public.pin_note_review_session_identity();

-- Closes sessions whose tab went away without a clean pagehide (crash, killed
-- process, network loss, OS sleep). Called opportunistically by the client on
-- every NoteDetailView mount, scoped to the caller's own rows -- v_actor is
-- the ownership check beyond RLS, the same belt-and-braces shape 0008's
-- create_note_follow_up_tasks uses.
CREATE OR REPLACE FUNCTION public.close_stale_review_sessions(p_timeout_seconds integer DEFAULT 300)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_closed integer;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_timeout_seconds < 60 THEN
    RAISE EXCEPTION 'timeout too short' USING ERRCODE = '22023';
  END IF;

  UPDATE public.note_review_sessions
     SET closed_at = last_heartbeat_at,
         close_reason = 'timeout'
   WHERE physician_id = v_actor
     AND closed_at IS NULL
     AND last_heartbeat_at < now() - make_interval(secs => p_timeout_seconds);

  GET DIAGNOSTICS v_closed = ROW_COUNT;
  RETURN v_closed;
END;
$$;

REVOKE ALL ON FUNCTION public.close_stale_review_sessions(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.close_stale_review_sessions(integer) TO authenticated;

-- pilot_metric_events gains one descriptive column; duration_ms's shape does
-- not change, only what it is computed from.
ALTER TABLE public.pilot_metric_events
  ADD COLUMN IF NOT EXISTS duration_sessions integer CHECK (duration_sessions IS NULL OR duration_sessions >= 0);

COMMENT ON COLUMN public.pilot_metric_events.duration_ms IS
  'For note_approved: idle-excluded active milliseconds across every review session (any tab, any device) recorded for this note before signing, deduplicated by wall-clock-interval union -- not a sum of per-session durations. See note_review_sessions and mergeReviewSessions() in src/lib/reviewBurden.ts.';
COMMENT ON COLUMN public.pilot_metric_events.duration_sessions IS
  'For note_approved: count of distinct note_review_sessions rows (across all tabs/devices) that contributed to duration_ms. A raw visit count, not the count of merged/deduplicated time blocks.';
