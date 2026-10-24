-- Indexes for the finish-my-day queries.
--
-- The screen asks four status questions across the clinician's whole history
-- rather than across a date window. That is deliberate — an unsigned note from
-- three months ago is the one most likely to have been forgotten, and a 30-day
-- window is how it was being lost — but a status filter with no date bound is
-- a sequential scan unless the index leads with the columns it filters on.
--
-- Each index below is (physician_id, status, <time> DESC): the physician
-- narrows to one clinician's rows, the status to the ones still outstanding,
-- and the time ordering lets the page limit be satisfied from the index rather
-- than by sorting what comes back.
--
-- CONCURRENTLY is deliberately NOT used. These run inside the migration
-- transaction like every other migration in this repo, and the tables are a
-- solo clinician's — small enough that the lock is measured in milliseconds.
-- A concurrent build would have to run outside a transaction, which this
-- migration runner does not do.

-- Visits that happened, newest first. The partial predicate keeps the index to
-- the rows the screen can ever ask about: a cancelled or no-show appointment
-- has nothing to document, and a scheduled one has not happened yet.
CREATE INDEX IF NOT EXISTS idx_appointments_physician_open_visits
  ON public.appointments (physician_id, scheduled_at DESC)
  WHERE status IN ('checked-in', 'in-room', 'with-provider', 'checkout', 'completed');

-- Notes the screen can still be waiting on. `approved` is included because a
-- signed note is outstanding until the handoff ledger confirms it reached the
-- EMR, and `rejected` because a rejected note leaves its visit undocumented
-- rather than closing it.
CREATE INDEX IF NOT EXISTS idx_patient_notes_physician_open
  ON public.patient_notes (physician_id, created_at DESC)
  WHERE status IN ('draft', 'transcript_pending', 'soap_pending', 'approved', 'rejected');

-- Recordings that can still be outstanding. The existing
-- idx_encounter_recordings_open covers status = 'recording' only, so a row the
-- retention purge marked expired — which the screen reports as audio no longer
-- available — was not covered by anything.
CREATE INDEX IF NOT EXISTS idx_encounter_recordings_unfinished
  ON public.encounter_recordings (physician_id, updated_at DESC)
  WHERE status IN ('recording', 'expired');

COMMENT ON INDEX public.idx_appointments_physician_open_visits IS
  'Finish-my-day: visits that happened, for one clinician, newest first.';
COMMENT ON INDEX public.idx_patient_notes_physician_open IS
  'Finish-my-day: notes not yet signed, or signed without a confirmed EMR handoff.';
COMMENT ON INDEX public.idx_encounter_recordings_unfinished IS
  'Finish-my-day: recordings still open or expired, including those the purge marked.';
