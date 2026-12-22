-- A note that has been started and never saved.
--
-- note_drafts keeps the unsaved edits to a note that exists. A new note has no
-- row to hang one from, so nothing kept it: a doctor called away while typing
-- one came back to find the idle sign-out had taken the whole visit, and a
-- crash or a flat battery did the same.
--
-- Creating the note itself on a timer is not the answer. That is the
-- clinician's decision, it uses up one of a trial's free notes, and a note with
-- no patient or no complaint yet does not belong on a chart. So the text waits
-- here, readable only by the clinician who typed it, until the note is saved or
-- they throw it away.
--
-- One row per editor, not one per clinician: two new notes in two tabs are two
-- notes, and the second must not overwrite the first.

CREATE TABLE public.new_note_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- The chart and the visit chosen so far, if any. The foreign key is also what
  -- carries a draft along when two charts are merged.
  patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE,
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  chief_complaint text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  transcript text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_new_note_drafts_physician
  ON public.new_note_drafts (physician_id, updated_at DESC);

ALTER TABLE public.new_note_drafts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.new_note_drafts FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.new_note_drafts TO authenticated;
GRANT ALL ON public.new_note_drafts TO service_role;

CREATE POLICY "Physicians can read their own new notes"
  ON public.new_note_drafts FOR SELECT
  TO authenticated USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can keep their own new notes"
  ON public.new_note_drafts FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

CREATE POLICY "Physicians can replace their own new notes"
  ON public.new_note_drafts FOR UPDATE
  TO authenticated USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

CREATE POLICY "Physicians can discard their own new notes"
  ON public.new_note_drafts FOR DELETE
  TO authenticated USING (auth.uid() = physician_id);

COMMENT ON TABLE public.new_note_drafts IS
  'Text of a note not saved for the first time yet, one row per open editor. Written by autosave; deleted when the note is saved or the text discarded. Never a note: nothing here is on a chart.';
