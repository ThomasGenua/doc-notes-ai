-- New accounts default to 30-day encounter-audio retention.
--
-- The recording of a consultation is the most identifying artefact in the
-- chart — the patient's own voice — and until now the default was to keep it
-- forever: profiles.encounter_audio_retention_days started NULL, and NULL
-- means "never purge". A physician got indefinite retention not by deciding
-- anything but by not finding a setting. The privacy assessment
-- (docs/regulatory/phipa-pia.md) flags exactly this.
--
-- Thirty days, because the audio is working material, not the record. The
-- note is the record, it is checked against its transcript during review, and
-- both the note and the transcript are retained under the chart's own
-- schedule. Thirty days is enough for any plausible re-review or regeneration
-- of a recent note while keeping "we hold your voice recordings" a bounded
-- statement a clinic can make to a patient.
--
-- EXISTING NULL ROWS ARE DELIBERATELY LEFT ALONE. The settings screen offers
-- "keep indefinitely" as an explicit choice, and it is stored as the same
-- NULL as "never opened the settings screen". Backfilling would silently
-- reverse a choice a clinician may have made on purpose, and acting on it
-- would DELETE clinical audio — the one direction this system never guesses
-- in. The cost is honest: the default protects accounts created after this
-- migration; anyone earlier keeps whatever state they had, and the settings
-- screen shows them which that is.
ALTER TABLE public.profiles
  ALTER COLUMN encounter_audio_retention_days SET DEFAULT 30;

COMMENT ON COLUMN public.profiles.encounter_audio_retention_days IS
  'Days encounter recordings are kept before the purge removes them. NULL = keep indefinitely (an explicit choice in settings; also the pre-default legacy state). New rows default to 30.';
