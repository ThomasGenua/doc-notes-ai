-- One encounter, one patient — enforced where the application is not the only
-- thing writing.
--
-- The scribe binds a session to a patient before the microphone opens and a
-- note requires a chart, so through the screens these already agree. Nothing
-- checked that they still agreed in the row. `patient_notes.appointment_id`
-- and `patient_notes.patient_id` are two independent foreign keys: one points
-- at a visit, the other at a chart, and nothing said they had to be the same
-- person's. The same is true of `encounter_recordings`.
--
-- A note filed against another patient's visit is not a cosmetic mismatch. It
-- is the visit that gets marked complete, it is what an EMR export carries,
-- and it is what a reviewer reads to decide what happened that day.
--
-- A trigger rather than a CHECK because the comparison spans tables, and a
-- trigger rather than application code because the application is not the only
-- writer: the API, a migration, a fix-up script and a future feature all reach
-- this table, and each would have to remember.
--
-- The message is prefixed `encounter_identity` so the client can recognise
-- this refusal specifically and say which two things disagree, rather than
-- reporting a generic save failure that invites pressing the button again.

CREATE OR REPLACE FUNCTION public.enforce_encounter_patient_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_appointment_patient uuid;
BEGIN
  -- Not linked to a visit is ordinary: a walk-in has no appointment. Absent is
  -- not disagreement, and refusing it would block documenting one.
  IF NEW.appointment_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT patient_id INTO v_appointment_patient
    FROM public.appointments
   WHERE id = NEW.appointment_id;

  -- An appointment with no patient of its own cannot disagree with anything.
  IF v_appointment_patient IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.patient_id IS DISTINCT FROM v_appointment_patient THEN
    RAISE EXCEPTION
      'encounter_identity: % is for patient %, but the visit belongs to patient %',
      TG_TABLE_NAME, NEW.patient_id, v_appointment_patient
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_encounter_patient_identity() IS
  'Refuses a row whose appointment belongs to a different patient than the row does. Raises encounter_identity so the client can name the disagreement.';

DROP TRIGGER IF EXISTS patient_notes_encounter_identity ON public.patient_notes;
CREATE TRIGGER patient_notes_encounter_identity
  BEFORE INSERT OR UPDATE ON public.patient_notes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_encounter_patient_identity();

DROP TRIGGER IF EXISTS encounter_recordings_encounter_identity ON public.encounter_recordings;
CREATE TRIGGER encounter_recordings_encounter_identity
  BEFORE INSERT OR UPDATE ON public.encounter_recordings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_encounter_patient_identity();
