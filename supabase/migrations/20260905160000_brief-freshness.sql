-- Making a cached pre-chart brief know what it was made from.
--
-- TWO DEFECTS THIS CLOSES
--
-- 1. The cache is keyed on the appointment and the physician, and it is read
--    BEFORE the appointment row is loaded. An appointment reassigned to a
--    different patient therefore serves the previous patient's brief — a
--    summary of somebody else's chart, presented as this patient's, at the
--    moment the clinician is walking in. `patient_id` is on the table already
--    and was simply never checked; the route now compares it and this migration
--    makes the column NOT NULL so it cannot be written without one.
--
-- 2. A brief has no idea whether the chart moved underneath it. Results arrive,
--    prescriptions change, notes get signed — and the cached paragraph is
--    returned as current indefinitely. `source_fingerprint` records what was
--    read and at which versions, so the route can tell a brief that is merely
--    old from one that is out of date, and say which.
--
-- The comparison window is stored too. A brief is an answer to "what changed
-- since when", and without the window it is an answer to an unstated question.

ALTER TABLE public.appointment_briefs
  ADD COLUMN IF NOT EXISTS comparison_from timestamptz;

ALTER TABLE public.appointment_briefs
  ADD COLUMN IF NOT EXISTS comparison_to timestamptz;

ALTER TABLE public.appointment_briefs
  ADD COLUMN IF NOT EXISTS from_encounter_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL;

-- [{ id, type, version, recordedAt }] for every row the brief was built from.
-- A set difference against the same query today answers "has anything relevant
-- changed", including a record that was REMOVED — which a max-timestamp check
-- cannot see.
ALTER TABLE public.appointment_briefs
  ADD COLUMN IF NOT EXISTS source_fingerprint jsonb NOT NULL DEFAULT '[]'::jsonb;

-- The deterministic comparison, kept beside the prose. The model summarises
-- this; storing it means a brief can be re-rendered, and audited, without
-- asking a model anything.
ALTER TABLE public.appointment_briefs
  ADD COLUMN IF NOT EXISTS changes jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Which categories were looked at, which were unavailable, and which were cut
-- short by a limit. Shown to the clinician, because a brief that silently
-- omits a category reads as evidence that the category is empty.
ALTER TABLE public.appointment_briefs
  ADD COLUMN IF NOT EXISTS coverage jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.appointment_briefs.source_fingerprint IS
  'Every record the brief was built from, with its version. Compared against the chart to decide whether the brief is still current.';

COMMENT ON COLUMN public.appointment_briefs.changes IS
  'The deterministic comparison the summary was written from. Computed from rows, not by a model.';

COMMENT ON COLUMN public.appointment_briefs.coverage IS
  'Which source categories were available, unavailable or truncated. A silent omission reads as an empty category.';

-- Existing rows predate the fingerprint, so they cannot be shown to be current.
-- Emptying them is deliberate: an empty fingerprint never matches the chart, so
-- every legacy brief is treated as out of date and regenerated on next open.
-- The alternative — trusting them — is the bug this migration exists to fix.
UPDATE public.appointment_briefs
   SET source_fingerprint = '[]'::jsonb
 WHERE source_fingerprint IS NULL;

-- A brief without a patient is a brief that cannot be checked against the
-- appointment it is being served for.
ALTER TABLE public.appointment_briefs
  ALTER COLUMN patient_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS appointment_briefs_patient_idx
  ON public.appointment_briefs (patient_id, generated_at DESC);
