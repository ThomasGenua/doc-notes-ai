-- Corrects what 0016 says pilot_metric_events.duration_ms means.
--
-- 0016 described the total as "deduplicated by wall-clock-interval union --
-- not a sum of per-session durations". That was an earlier draft of
-- mergeReviewSessions(), replaced before merge because it under-counted: what
-- shipped SUMS sessions from the same browser (one tab holds focus at a time,
-- so their active time cannot overlap) and only bounds overlapping sessions
-- across devices. A column comment is what an analyst reading the schema is
-- told the number is, so it should say what the number is.
--
-- A new migration rather than an edit: the runner refuses a changed checksum
-- on an applied file (docs/deployment.md, "Migration sequencing").

COMMENT ON COLUMN public.pilot_metric_events.duration_ms IS
  'For note_approved: idle-excluded active milliseconds across every note_review_sessions row recorded for this note before signing. Sessions from the same browser are summed (one tab holds focus at a time, so they cannot overlap); overlapping sessions on different devices count once, bounded by the longer. See mergeReviewSessions() in src/lib/reviewBurden.ts. Rows written before migration 0016 hold the final browser visit only.';
