-- A clinician in the pilot can say that something went wrong, from the screen
-- it went wrong on.
--
-- The metrics already count what happened — drafts approved and rejected,
-- recordings that failed — but not why a clinician was unhappy with a draft
-- they approved anyway, or that the scribe was too slow to use between two
-- patients. That feedback reached the operator, if at all, by email or phone,
-- detached from the note it was about.
--
-- A report is one more PHI-free metric event rather than a table of its own.
-- pilot_metric_events holds enums, numbers, uuids and timestamps and nothing
-- else; a free-text box beside a clinical note would be filled with clinical
-- detail sooner or later, so there is none. What the clinician says is a kind
-- from a closed list, the screen they said it on, and the note or scribe
-- session it concerns. The operator follows up with the clinician, who has
-- the chart; the report never needs to carry it. It keeps the table's row
-- security, its retention purge and its account-deletion cascade unchanged.

ALTER TABLE public.pilot_metric_events
    DROP CONSTRAINT IF EXISTS pilot_metric_events_event_check;

ALTER TABLE public.pilot_metric_events
    ADD CONSTRAINT pilot_metric_events_event_check CHECK (event IN (
      'recording_started',
      'recording_failed',
      'transcription_failed',
      'transcription_recovered',
      'note_drafted',
      'note_attached',
      'note_approved',
      'note_rejected',
      'problem_reported'
    ));

ALTER TABLE public.pilot_metric_events
  ADD COLUMN problem_kind text CHECK (problem_kind IN (
    'draft_invented',     -- the draft says something that was not said
    'draft_missed',       -- something that was said is not in the draft
    'draft_misplaced',    -- right content, wrong section or wrong patient detail
    'recording_failed',   -- the recording did not start, stopped or was lost
    'transcription_wrong',-- the transcript misheard what was said
    'too_slow',           -- it worked, but too slowly to use between patients
    'hard_to_use',        -- a control was confusing or in the way
    'other'
  )),
  ADD COLUMN problem_screen text CHECK (problem_screen IN ('scribe', 'note')),
  -- Both or neither, and only on a report: a kind on any other event would be a
  -- second, unreviewed meaning for that event.
  ADD CONSTRAINT pilot_metric_events_problem_shape CHECK (
    (event = 'problem_reported') = (problem_kind IS NOT NULL)
    AND (problem_kind IS NULL) = (problem_screen IS NULL)
  );

COMMENT ON COLUMN public.pilot_metric_events.problem_kind IS
  'problem_reported only: what the clinician said went wrong, from a closed list. There is deliberately no free-text column.';
COMMENT ON COLUMN public.pilot_metric_events.problem_screen IS
  'problem_reported only: the screen the report was made from.';
