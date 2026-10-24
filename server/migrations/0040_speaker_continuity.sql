-- A clinician may explicitly link request-local voices. No biometric identity
-- inference, transcript rewrite, or automatic propagation between recordings.
ALTER TABLE public.note_audio_indexes
  ADD COLUMN speaker_links jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(speaker_links)='object' AND octet_length(speaker_links::text)<=500000),
  ADD COLUMN speaker_version integer NOT NULL DEFAULT 1 CHECK (speaker_version>0),
  ADD COLUMN speaker_previous_state jsonb,
  ADD COLUMN speaker_mutation_id uuid,
  ADD COLUMN speaker_mutation_hash text;
COMMENT ON COLUMN public.note_audio_indexes.speaker_links IS 'Clinician-confirmed voice groups for this exact index only; opaque group IDs are not person identities.';
