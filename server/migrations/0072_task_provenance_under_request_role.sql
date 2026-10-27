-- Keep a follow-up task's provenance guarded now that requests assume a role.
--
-- 0027's guard let an update through whenever current_user differed from
-- session_user. That meant a SECURITY DEFINER function (the patient merge) or a
-- foreign-key action, because a request through the data API ran as the role
-- it connected with. Since #252, withActor runs every user transaction under
-- SET LOCAL ROLE authenticated so row security applies, so current_user differs
-- from session_user on every request and the guard waved them all through. A
-- clinician's plain UPDATE could move a reminder made from a note to another
-- patient, re-point or re-quote it, or mark it reconciled.
--
-- The body is 0027's. Only the exemption changes: it no longer covers the
-- request role, so definer functions and referential actions keep it and data
-- API requests do not.
CREATE OR REPLACE FUNCTION public.guard_task_provenance() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_reconciling boolean := COALESCE(current_setting('app.reconciling_task', true), '') = NEW.id::text;
BEGIN
  IF OLD.source_note_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- A SECURITY DEFINER function (the patient merge) or a foreign-key action
  -- runs as another role than the one that connected. A request through the
  -- data API runs as the role it connected with, or as `authenticated`.
  IF current_user <> session_user AND current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;

  IF NEW.source_note_id IS DISTINCT FROM OLD.source_note_id
     AND NOT (NEW.source_note_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.patient_notes WHERE id = OLD.source_note_id)) THEN
    RAISE EXCEPTION 'a reminder made from a note keeps its source note' USING ERRCODE = '23514';
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id
     AND NOT (NEW.patient_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.patients WHERE id = OLD.patient_id)) THEN
    RAISE EXCEPTION 'a reminder made from a note keeps its patient' USING ERRCODE = '23514';
  END IF;
  IF NEW.source_quote IS DISTINCT FROM OLD.source_quote THEN
    RAISE EXCEPTION 'a reminder made from a note keeps the passage it came from' USING ERRCODE = '23514';
  END IF;
  IF NEW.origin IS DISTINCT FROM OLD.origin THEN
    RAISE EXCEPTION 'a reminder made from a note keeps its origin' USING ERRCODE = '23514';
  END IF;
  IF (NEW.source_note_version IS DISTINCT FROM OLD.source_note_version
      OR NEW.source_reconciled_at IS DISTINCT FROM OLD.source_reconciled_at)
     AND NOT v_reconciling THEN
    RAISE EXCEPTION 'only reconciling against the note moves the version a reminder was made from'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
