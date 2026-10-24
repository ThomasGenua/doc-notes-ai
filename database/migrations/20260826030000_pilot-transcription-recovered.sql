-- A recording that fails to transcribe is no longer the end of the encounter:
-- the audio is retained and can be sent again. That makes "how often does a
-- failed upload actually cost a consultation?" a question the pilot can answer
-- with a number instead of an anecdote, but only if recovery is recorded as
-- distinctly as failure.
--
-- transcription_failed keeps its meaning — the attempt failed — so a session
-- that fails and then recovers emits both, and the pair is what the report
-- divides. Reusing transcription_failed alone would have made a rescued
-- encounter indistinguishable from a lost one, which is the measurement that
-- matters most here.
--
-- The original constraint is declared inline on the column and therefore
-- auto-named by PostgreSQL. That name is not a guess: it was read back from
-- pg_constraint on a database built by running these migrations from scratch.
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
      'note_rejected'
    ));
