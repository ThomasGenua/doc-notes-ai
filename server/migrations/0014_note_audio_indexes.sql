-- A listening index that survives the tab, and is bound to exactly what it
-- indexed.
--
-- The index that lets a verified transcript quote jump to the minute of
-- recording it came from was built in the browser: download the whole
-- recording, cut it into one-minute WAVs, send each to the transcription
-- gateway, hold the result in component state. Close the note and it is gone;
-- cancel and the paid requests already made are gone; open the same note
-- tomorrow and every request is made again. Nothing recorded that the work had
-- been done, so nothing could reuse it, resume it, or say what it had cost.
--
-- This table is the server-side record of a build. One row per (note,
-- recording object, byte length, transcript version, model) — every input that
-- could change what the index means — so a row is reused only when all of
-- them match and is otherwise a different index. Completed segments are
-- appended as they finish, which is what makes a cancelled or interrupted
-- build resumable from where it stopped rather than from the beginning.
--
-- WHAT IT MUST NEVER OUTLIVE. The recording: when the retention purge deletes
-- a note's audio it deletes these rows too (server/src/cron/
-- purge-encounter-audio.ts), because links into audio that no longer exists
-- are worse than no links. The consent: a withdrawal recorded for the patient
-- discards their indexes here, by trigger, so it holds for every path that can
-- record one. The note: ON DELETE CASCADE.
--
-- WHAT `timing` PROMISES. 'segment' means every boundary is a measured PCM
-- offset — this minute of audio, cut by this server — and nothing finer.
-- 'provider-segment' means the transcription provider returned its own
-- timestamps and they were kept. The current model returns none, and the
-- column says so rather than letting the screen imply sentence-level links
-- it cannot back.

CREATE TABLE IF NOT EXISTS public.note_audio_indexes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  note_id uuid NOT NULL REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  -- The recording object. Keys are minted unique per upload, so a different
  -- recording is a different key; the byte length is the cheap second check
  -- that the object behind the key is the one that was read.
  audio_path text NOT NULL,
  audio_bytes bigint NOT NULL CHECK (audio_bytes > 0),
  -- SHA-256 of the transcript text the quotes will be matched against, as the
  -- screen displays it. A transcript edited by one character is a different
  -- version and gets no links from this index.
  transcript_hash text NOT NULL CHECK (transcript_hash ~ '^[0-9a-f]{64}$'),
  model text NOT NULL,
  timing text NOT NULL CHECK (timing IN ('segment', 'provider-segment')),
  status text NOT NULL DEFAULT 'building'
    CHECK (status IN ('building', 'complete', 'cancelled', 'failed')),
  total_segments integer NOT NULL CHECK (total_segments BETWEEN 1 AND 20),
  -- Completed segments in order: [{"index", "start", "end", "text",
  -- "provider": [{"start","end","text"}] | null}]. Appended one at a time as
  -- each request returns, never rewritten.
  segments jsonb NOT NULL DEFAULT '[]'::jsonb,
  requests_made integer NOT NULL DEFAULT 0,
  audio_seconds_sent numeric NOT NULL DEFAULT 0,
  failure text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  last_used_at timestamptz,
  UNIQUE (physician_id, note_id, audio_path, audio_bytes, transcript_hash, model)
);

COMMENT ON TABLE public.note_audio_indexes IS
  'Server-side record of a recording listening index: which recording, which transcript version, which model, what has been transcribed so far. Deleted with the audio it indexes and on consent withdrawal.';
COMMENT ON COLUMN public.note_audio_indexes.timing IS
  'segment: boundaries are this server''s measured PCM offsets, nothing finer. provider-segment: the transcription provider returned timestamps and they were kept. Never claim finer timing than this column states.';
COMMENT ON COLUMN public.note_audio_indexes.segments IS
  'Completed segments only, appended as each returns. Their text is derived from audio the physician already holds the transcript of; it is not a second transcript of record.';

CREATE INDEX IF NOT EXISTS note_audio_indexes_note_idx ON public.note_audio_indexes (note_id);
CREATE INDEX IF NOT EXISTS note_audio_indexes_patient_idx ON public.note_audio_indexes (patient_id) WHERE patient_id IS NOT NULL;

ALTER TABLE public.note_audio_indexes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Physicians see their own audio indexes" ON public.note_audio_indexes;
CREATE POLICY "Physicians see their own audio indexes"
  ON public.note_audio_indexes FOR SELECT TO authenticated
  USING (physician_id = auth.uid());
DROP POLICY IF EXISTS "Physicians create their own audio indexes" ON public.note_audio_indexes;
CREATE POLICY "Physicians create their own audio indexes"
  ON public.note_audio_indexes FOR INSERT TO authenticated
  WITH CHECK (physician_id = auth.uid());
DROP POLICY IF EXISTS "Physicians update their own audio indexes" ON public.note_audio_indexes;
CREATE POLICY "Physicians update their own audio indexes"
  ON public.note_audio_indexes FOR UPDATE TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());
DROP POLICY IF EXISTS "Physicians discard their own audio indexes" ON public.note_audio_indexes;
CREATE POLICY "Physicians discard their own audio indexes"
  ON public.note_audio_indexes FOR DELETE TO authenticated
  USING (physician_id = auth.uid());

-- Both roles, for the reason 0011 and 0013 spell out: gptdoc_api is a member
-- of service_role, so a privilege left there is the API role's by another
-- name. No TRUNCATE (0013's default privileges already withhold it; stated
-- here so a later GRANT ALL is a visible reversal).
REVOKE ALL ON public.note_audio_indexes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.note_audio_indexes TO authenticated, service_role;

DROP TRIGGER IF EXISTS update_note_audio_indexes_updated_at ON public.note_audio_indexes;
CREATE TRIGGER update_note_audio_indexes_updated_at
  BEFORE UPDATE ON public.note_audio_indexes
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- Consent withdrawal discards the indexes built under the grant
-- ---------------------------------------------------------------------------

-- The index is derived from audio that left the platform under a consent that
-- has just been taken back. Keeping it would keep using the product of that
-- processing; a build in progress is also stopped, because the job re-reads
-- its row between segments and finds it gone.
--
-- A trigger rather than a line in the consent route, so it holds for every
-- path that can record a withdrawal — the route, a future RPC, an import.
-- SECURITY DEFINER because the person recording a withdrawal may not be the
-- physician who owns the index rows (recorded_by is not physician_id), and the
-- withdrawal must reach them regardless. The body deletes rows for exactly the
-- (physician, patient) pair on the event and nothing else.
CREATE OR REPLACE FUNCTION private.discard_audio_indexes_on_withdrawal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.action = 'withdrawn' THEN
    DELETE FROM public.note_audio_indexes
     WHERE physician_id = NEW.physician_id AND patient_id = NEW.patient_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.discard_audio_indexes_on_withdrawal() FROM PUBLIC;

DROP TRIGGER IF EXISTS discard_audio_indexes_on_withdrawal ON public.patient_ai_consent_events;
CREATE TRIGGER discard_audio_indexes_on_withdrawal
  AFTER INSERT ON public.patient_ai_consent_events
  FOR EACH ROW EXECUTE FUNCTION private.discard_audio_indexes_on_withdrawal();
