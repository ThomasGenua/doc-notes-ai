-- An unsigned note that came from the scribe can be deleted like any other.
--
-- scribe_workspaces.note_id referenced patient_notes with no ON DELETE clause
-- (NO ACTION), so deleting a note that had been attached from the scribe was
-- refused with a foreign-key error — and the API reported that as "references a
-- record that does not exist". Signed notes are still protected by the
-- record-integrity trigger; this only changes what happens to the workspace row
-- that pointed at a note that is legitimately gone.
--
-- The row stays as a tombstone (state 'attached') so a visit that was closed is
-- never resurrected as an empty editor; it just no longer names a note. Load
-- offers "already attached: open note" only while note_id is set.
ALTER TABLE public.scribe_workspaces DROP CONSTRAINT scribe_workspaces_note_id_fkey;
ALTER TABLE public.scribe_workspaces
  ADD CONSTRAINT scribe_workspaces_note_id_fkey
  FOREIGN KEY (note_id) REFERENCES public.patient_notes(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.scribe_workspaces.note_id IS
  'The note this visit was attached as. NULL once that unsigned note has been deleted; signed notes cannot be deleted.';
