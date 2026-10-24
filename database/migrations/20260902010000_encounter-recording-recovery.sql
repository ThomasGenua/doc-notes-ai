-- A recording that was captured is never only in a browser tab.
--
-- Encounter audio lived in `useVoiceDictation` as `pcmRef` and
-- `failedChunksRef` — two useRefs. That is enough to retry a transcription
-- that failed on the network, which is what it was built for, and it is
-- nothing at all if the tab is closed, the browser crashes, the laptop
-- sleeps badly or the clinician navigates away. The audio is uploaded only at
-- the end, when the note is attached, so everything before that point had no
-- durable copy anywhere.
--
-- Of all the work this product can lose, a recording is the piece that cannot
-- be redone: the patient has gone home. A draft can be retyped from the
-- transcript; a transcript can be regenerated from the audio; the audio has no
-- upstream.
--
-- WHY THIS IS A SERVER-SIDE ROW AND NOT INDEXEDDB
--
-- The obvious cheap fix is to buffer the samples in browser storage. That
-- storage is unencrypted, survives reboots, and sits on whatever laptop the
-- clinician owns — so it would leave consultation audio, which is PHI, at
-- rest on an endpoint nobody is managing. The audio already has a home: S3
-- behind the API, with a retention purge keyed to
-- profiles.encounter_audio_retention_days. This table points at that home
-- while the encounter is still running, so recovery reads from the same
-- storage the finished note would have used, under the same retention.
--
-- Rows are pointers and counters. No transcript, no note text, no patient
-- name — nothing here is clinical content, and the audio itself stays in
-- object storage where the purge can reach it.

CREATE TABLE IF NOT EXISTS public.encounter_recordings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- public.users, not auth.users: the latter is an empty compatibility shim
  -- left over from previous hosted database platform, so a foreign key into it can never be satisfied.
  -- check:schema refuses that, which is how this line was caught.
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- The encounter this belongs to. Notes now require a chart and the scribe
  -- binds the session before the microphone opens, so a recovered recording
  -- always knows whose it is.
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  -- The object keys holding this recording's audio, in the order it was
  -- spoken. Keys, not a prefix: /storage/upload-url ignores the path the
  -- client asks for and mints `<userId>/<uuid>.<ext>` itself, so a prefix
  -- computed here would name objects that do not exist. Order is the array's
  -- own — the segments are transcribed in sequence and joined, and reordering
  -- them yields a fluent transcript of a conversation that did not happen.
  segment_keys text[] NOT NULL DEFAULT '{}',
  duration_seconds integer NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  -- recording : still open, and what the recovery prompt offers
  -- claimed   : its transcript reached a note, nothing left to recover
  -- discarded : the clinician was asked and said no
  -- expired   : nobody came back for it and the audio has been purged. Kept
  --             distinct from discarded so the pilot can tell a recording a
  --             clinician rejected from one they never saw.
  status text NOT NULL DEFAULT 'recording'
    CHECK (status IN ('recording', 'claimed', 'discarded', 'expired')),
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The recovery query: this clinician's still-open recordings, newest first.
CREATE INDEX IF NOT EXISTS idx_encounter_recordings_open
  ON public.encounter_recordings (physician_id, updated_at DESC)
  WHERE status = 'recording';

ALTER TABLE public.encounter_recordings ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON public.encounter_recordings TO authenticated;
GRANT ALL ON public.encounter_recordings TO service_role;

DROP POLICY IF EXISTS "Physicians can view their own recordings" ON public.encounter_recordings;
CREATE POLICY "Physicians can view their own recordings"
  ON public.encounter_recordings FOR SELECT
  TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can open their own recordings" ON public.encounter_recordings;
CREATE POLICY "Physicians can open their own recordings"
  ON public.encounter_recordings FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can update their own recordings" ON public.encounter_recordings;
CREATE POLICY "Physicians can update their own recordings"
  ON public.encounter_recordings FOR UPDATE
  TO authenticated USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id);

COMMENT ON TABLE public.encounter_recordings IS
  'Open encounter recordings and where their audio segments are stored. Pointers and counters only — no clinical content.';
