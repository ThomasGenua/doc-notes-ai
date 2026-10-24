-- Ambient scribe: retain what the note was built from.
--
-- Until now a voice-generated note kept only the finished SOAP text. The
-- transcript column existed but the voice generator never wrote to it, and the
-- audio was discarded the moment recognition ended — so a clinician who wanted
-- to check what was actually said had nothing to check against.
--
--   transcript_turns  speaker-attributed turns, [{ "speaker": "clinician"
--                     | "patient" | "other", "text": "..." }]. Inferred from
--                     the transcript text by an AI pass, NOT acoustic
--                     diarization — the label is a best guess and the UI says
--                     so. Null when diarization was never run.
--   audio_path        key in the patient-documents bucket. The existing bucket
--                     is reused rather than a new one because the standalone
--                     API server addresses a single bucket by environment
--                     variable (server/src/storage/routes.ts) and its client
--                     shim ignores the bucket argument entirely; a second
--                     bucket would silently write to the wrong place on that
--                     backend. Audio lives under <physician_id>/encounter-audio/
--                     which still satisfies the bucket's first-segment RLS.
--   audio_duration_seconds
--                     recording length, so the UI can show it without
--                     fetching the object.
ALTER TABLE public.patient_notes
  ADD COLUMN IF NOT EXISTS transcript_turns jsonb,
  ADD COLUMN IF NOT EXISTS audio_path text,
  ADD COLUMN IF NOT EXISTS audio_duration_seconds integer;

-- Retained audio is PHI and is deleted with its note. patient_documents rows
-- get cleaned up by the app; these objects have no row of their own, so the
-- path is recorded here and removed alongside the note.
COMMENT ON COLUMN public.patient_notes.audio_path IS
  'Storage key of the retained encounter recording. Delete the object when the note is deleted.';

COMMENT ON COLUMN public.patient_notes.transcript_turns IS
  'AI-inferred speaker turns for transcript. Not acoustic diarization; treat labels as approximate.';
