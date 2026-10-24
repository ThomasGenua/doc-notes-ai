-- Retention for encounter audio.
--
-- The ambient scribe now keeps the recording a note was generated from. That
-- is the most identifying artefact in the chart — the patient's own voice —
-- and nothing deleted it except deleting the note. A recording kept forever
-- because no one chose a period is not a decision, it is the absence of one.
--
-- Deliberately opt-in and null by default. Retention periods for clinical
-- source material are a legal and clinical judgement that varies by
-- jurisdiction (PHIPA, HIA, and provincial college guidance all differ), and
-- guessing a default here would mean silently destroying PHI on a number this
-- migration invented. NULL keeps today's behaviour and the setting UI states
-- plainly that recordings are kept indefinitely until a period is chosen.
--
-- Note this governs the audio only. The transcript and the note remain part of
-- the clinical record and are untouched; the point of a retention period is
-- that the working material can go once the note it produced is settled.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS encounter_audio_retention_days integer;

COMMENT ON COLUMN public.profiles.encounter_audio_retention_days IS
  'Days to keep encounter recordings before purge. NULL keeps them indefinitely.';

-- A period has to be long enough to be useful and short enough to mean
-- something. Below a day the purge granularity makes the setting meaningless;
-- above ten years it is indistinguishable from keeping them.
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_audio_retention_range;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_audio_retention_range
  CHECK (
    encounter_audio_retention_days IS NULL
    OR (encounter_audio_retention_days BETWEEN 1 AND 3650)
  );

-- The purge scans for expired recordings across all physicians on a schedule,
-- so it reads patient_notes by audio presence rather than by owner. Without
-- this the job degrades to a sequential scan of every note ever written.
CREATE INDEX IF NOT EXISTS idx_patient_notes_audio_pending_purge
  ON public.patient_notes (created_at)
  WHERE audio_path IS NOT NULL;
