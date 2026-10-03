-- Bounded one-minute range reads support up to 90 minutes. Provider speaker IDs
-- are scoped to each independent request, never treated as cross-minute identities.
ALTER TABLE public.note_audio_indexes DROP CONSTRAINT note_audio_indexes_total_segments_check;
ALTER TABLE public.note_audio_indexes ADD CONSTRAINT note_audio_indexes_total_segments_check CHECK (total_segments BETWEEN 1 AND 90);
ALTER TABLE public.note_audio_indexes ADD COLUMN audio_etag text NOT NULL DEFAULT '';
ALTER TABLE public.note_audio_indexes ADD COLUMN speaker_roles jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(speaker_roles) = 'object');

-- Older index rows have no immutable object identity; their empty ETag makes them
-- ineligible for reuse. A newly measured recording gets a separate index row.
DO $$
DECLARE old_constraint record;
BEGIN
  FOR old_constraint IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.note_audio_indexes'::regclass AND contype = 'u' LOOP
    EXECUTE format('ALTER TABLE public.note_audio_indexes DROP CONSTRAINT %I', old_constraint.conname);
  END LOOP;
END $$;
ALTER TABLE public.note_audio_indexes ADD CONSTRAINT note_audio_indexes_recording_version_unique
  UNIQUE (physician_id, note_id, audio_path, audio_bytes, audio_etag, transcript_hash, model);
COMMENT ON COLUMN public.note_audio_indexes.audio_etag IS 'Storage object identity checked by conditional byte-range reads; an index is not reused after same-size object replacement.';
COMMENT ON COLUMN public.note_audio_indexes.speaker_roles IS 'Explicit clinician role assignment keyed by request-local provider speaker ID; not AI-inferred identity.';
