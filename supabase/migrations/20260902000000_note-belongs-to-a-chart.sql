-- A note belongs to a chart.
--
-- `patient_id` was nullable and the note form asked for the patient by typing
-- a name into a text box, so notes reached this table with `patient_id: null`
-- against whatever string was entered — on no chart, absent from the patient's
-- own record, and indistinguishable from a note about someone else with a
-- similar name. Leaving the field blank stored one titled "Unnamed Patient".
--
-- The application half is in NoteDetailView, which now files against a chart
-- record and refuses to save without one. This is the half that holds when the
-- application is not what is writing.
--
-- A CHECK rather than SET NOT NULL, and NOT VALID, because notes predating the
-- rule exist and are part of the record. Rewriting them to satisfy a new
-- constraint, or guessing which chart they meant, would be the worse outcome:
-- they are what was documented at the time. This is the same choice made for
-- appointment statuses and vitals ranges.
--
-- NOT VALID still enforces UPDATE, so editing one of those legacy notes
-- requires saying which chart it belongs to. That is deliberate and it is why
-- this migration ships with the screen that asks: the note form shows the name
-- it was written under and requires a chart before it will save. Without that
-- screen this constraint would turn every legacy note into a raw 23514.
--
-- Deliberately not a foreign key: patient_notes_patient_id_fkey already exists.
-- A foreign key on a nullable column says "if filled in, it must be real"; this
-- says it must be filled in.

ALTER TABLE public.patient_notes
  DROP CONSTRAINT IF EXISTS patient_notes_patient_required;

ALTER TABLE public.patient_notes
  ADD CONSTRAINT patient_notes_patient_required
    CHECK (patient_id IS NOT NULL) NOT VALID;
