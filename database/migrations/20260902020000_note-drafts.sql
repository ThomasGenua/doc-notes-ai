-- Work in progress on a note, kept out of the note itself.
--
-- Nothing saved a note until the clinician pressed Save, so a tab that died
-- during review took every edit with it. The obvious fix is to write the note
-- itself on a timer, and it is the wrong one: snapshot_patient_note_revision()
-- writes a full row snapshot to note_revisions on every UPDATE. A twenty
-- minute review would leave several hundred snapshots — each carrying the
-- whole note and transcript — behind a history that exists so somebody can
-- read what changed and when. Autosaving into that turns a medico-legal record
-- into noise and stores the transcript a few hundred times.
--
-- So the in-progress text lives here instead, and patient_notes is written
-- only when the clinician saves. One draft per note, replaced in place, so
-- this table stays the size of the work outstanding rather than growing with
-- every keystroke. The same shape as encounter_recordings: the thing being
-- worked on is durable, and the record of truth is only written deliberately.
--
-- This holds note text and transcript, which is PHI. It is server-side under
-- RLS, reachable only by the clinician who wrote it, and deleted the moment
-- the draft is saved or discarded.

CREATE TABLE IF NOT EXISTS public.note_drafts (
  -- One per note. A second draft for the same note would be a second answer to
  -- "what is unsaved here", and nothing could say which was right.
  note_id uuid PRIMARY KEY REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  chief_complaint text,
  notes text,
  transcript text,
  -- The note version this draft was started from. If the note has moved on
  -- since, restoring blindly would overwrite whatever moved it.
  base_version integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_note_drafts_physician
  ON public.note_drafts (physician_id, updated_at DESC);

ALTER TABLE public.note_drafts ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.note_drafts TO authenticated;
GRANT ALL ON public.note_drafts TO service_role;

DROP POLICY IF EXISTS "Physicians can read their own drafts" ON public.note_drafts;
CREATE POLICY "Physicians can read their own drafts"
  ON public.note_drafts FOR SELECT
  TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can write their own drafts" ON public.note_drafts;
CREATE POLICY "Physicians can write their own drafts"
  ON public.note_drafts FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can replace their own drafts" ON public.note_drafts;
CREATE POLICY "Physicians can replace their own drafts"
  ON public.note_drafts FOR UPDATE
  TO authenticated USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can discard their own drafts" ON public.note_drafts;
CREATE POLICY "Physicians can discard their own drafts"
  ON public.note_drafts FOR DELETE
  TO authenticated USING (auth.uid() = physician_id);

COMMENT ON TABLE public.note_drafts IS
  'Unsaved edits to a note, one row per note. Written by autosave; deleted when the note is saved or the draft discarded. patient_notes is never written on a timer because every update snapshots a revision.';
