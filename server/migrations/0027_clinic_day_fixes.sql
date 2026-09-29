-- Clinic-day fixes: the overbooked visit that could not be checked in, a
-- finish-my-day query that can reach "caught up", and two follow-up task
-- guards.
--
-- Nothing here loosens a protection without saying which one and why. Each
-- section names what it changes, and the server tests for this migration
-- (server/src/authz/clinic-day-0027.test.ts) assert that the neighbouring
-- protections still hold.

-- ---------------------------------------------------------------------------
-- 1. Overlap: check a booking when it is booked or moved, not on every status
--    change.
--
-- enforce_appointment_conflict re-ran the overlap check on EVERY update that
-- named status. When a clinician deliberately overbooks, only the SECOND
-- booking carries overlap_override, so the visit booked first could never be
-- checked in, started or completed: its own row has no override, it overlaps
-- the second booking, and the check refused ("That time overlaps another
-- active appointment").
--
-- An existing booking is now re-checked only when something that decides its
-- overlap changes: the clinician, the start, the length, a return from
-- cancelled / no-show to an active status, or an override being withdrawn.
-- A status-only update is no longer refused. New bookings are checked exactly
-- as before.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_appointment_conflict()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_reparent boolean := false;
BEGIN
  -- Migration 0026 lets a merge re-point a visit at the chart being kept
  -- without this check, because the slot has not changed. This function
  -- replaces that one, so the exception is carried here; the helper is looked
  -- up at run time so the function stays valid wherever 0026 has not run.
  IF TG_OP = 'UPDATE' AND NEW.patient_id IS DISTINCT FROM OLD.patient_id
     AND to_regprocedure('public.patient_merge_reparents_only(jsonb,jsonb,text[])') IS NOT NULL THEN
    EXECUTE 'SELECT public.patient_merge_reparents_only($1, $2)'
      INTO v_reparent USING to_jsonb(OLD), to_jsonb(NEW);
    IF v_reparent THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.status IN ('cancelled', 'no-show') OR NEW.overlap_override THEN
    RETURN NEW;
  END IF;

  -- NEW.overlap_override is false from here on, so OLD.overlap_override being
  -- true means the override is being withdrawn: that is re-checked.
  IF TG_OP = 'UPDATE'
     AND NEW.physician_id IS NOT DISTINCT FROM OLD.physician_id
     AND NEW.scheduled_at IS NOT DISTINCT FROM OLD.scheduled_at
     AND NEW.duration_minutes IS NOT DISTINCT FROM OLD.duration_minutes
     AND OLD.status NOT IN ('cancelled', 'no-show')
     AND NOT OLD.overlap_override
  THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.physician_id::text, 0));

  IF EXISTS (
    SELECT 1
      FROM public.appointments a
     WHERE a.physician_id = NEW.physician_id
       AND a.id <> NEW.id
       AND a.status NOT IN ('cancelled', 'no-show')
       AND tstzrange(
             a.scheduled_at,
             a.scheduled_at + make_interval(mins => a.duration_minutes),
             '[)'
           )
           && tstzrange(
             NEW.scheduled_at,
             NEW.scheduled_at + make_interval(mins => NEW.duration_minutes),
             '[)'
           )
  ) THEN
    RAISE EXCEPTION 'appointment overlaps an existing booking'
      USING ERRCODE = '23P01';
  END IF;

  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Finish my day: which note documents a visit.
--
-- The screen read every visit and every note the clinician had ever written,
-- a page of each, and joined them in the browser. After about a hundred of
-- either the pages stopped lining up, the "cut short" banner became permanent,
-- and a documented visit whose note fell outside its page showed "No note
-- yet" — an invitation to write a duplicate.
--
-- appointments.documenting_note_id is the newest non-rejected note filed
-- against the visit. It is maintained by triggers on patient_notes and
-- recomputed by a trigger on appointments, so a client write to it is ignored.
-- The finish-day query can then ask for "visits with no documenting note"
-- directly, and read only unfinished work.
-- ---------------------------------------------------------------------------

ALTER TABLE public.appointments
  ADD COLUMN documenting_note_id uuid REFERENCES public.patient_notes(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.appointments.documenting_note_id IS
  'The newest non-rejected note filed against this visit. Derived by trigger from patient_notes; a client write is overwritten.';

-- Not granted to any API role: it is called only from the trigger functions
-- below, which run as their owner. A note counts only when it belongs to the
-- same clinician as the visit: a note another clinician filed against it (which
-- no policy should let happen) must not mark the visit as documented, or clear
-- it from that clinician's end-of-day list.
CREATE FUNCTION public.documenting_note_id_for(p_appointment_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT n.id
    FROM public.patient_notes n
    JOIN public.appointments a ON a.id = n.appointment_id AND a.physician_id = n.physician_id
   WHERE n.appointment_id = p_appointment_id
     AND n.status <> 'rejected'
   ORDER BY n.created_at DESC, n.id DESC
   LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.documenting_note_id_for(uuid) FROM PUBLIC;

-- The backfill is a derived-column fill, not a change anybody made, so the
-- change-notification, updated_at and audit triggers are held off for it. The
-- same pattern as the audit-chain migration; the triggers are back on before
-- the transaction ends, so no other session ever sees them disabled.
ALTER TABLE public.appointments DISABLE TRIGGER update_appointments_updated_at;
ALTER TABLE public.appointments DISABLE TRIGGER audit_appointments_changes;
ALTER TABLE public.appointments DISABLE TRIGGER notify_appointments_change;

UPDATE public.appointments a
   SET documenting_note_id = newest.note_id
  FROM (
    SELECT DISTINCT ON (n.appointment_id) n.appointment_id, n.id AS note_id
      FROM public.patient_notes n
      JOIN public.appointments ap ON ap.id = n.appointment_id AND ap.physician_id = n.physician_id
     WHERE n.appointment_id IS NOT NULL
       AND n.status <> 'rejected'
     ORDER BY n.appointment_id, n.created_at DESC, n.id DESC
  ) newest
 WHERE newest.appointment_id = a.id;

ALTER TABLE public.appointments ENABLE TRIGGER update_appointments_updated_at;
ALTER TABLE public.appointments ENABLE TRIGGER audit_appointments_changes;
ALTER TABLE public.appointments ENABLE TRIGGER notify_appointments_change;

-- A write that names the column gets the derived value, whatever it sent.
CREATE FUNCTION public.appointments_derive_documenting_note()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.documenting_note_id := public.documenting_note_id_for(NEW.id);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.appointments_derive_documenting_note() FROM PUBLIC;

CREATE TRIGGER appointments_derive_documenting_note_on_write
  BEFORE INSERT OR UPDATE OF documenting_note_id
  ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.appointments_derive_documenting_note();

-- Keeps the column current when a note is filed, re-filed, signed, rejected or
-- removed. Both the old and the new visit are recomputed, in id order so two
-- notes moving between the same pair of visits cannot deadlock. The row lock
-- makes a concurrent writer recompute against what the first one committed.
CREATE FUNCTION public.patient_notes_sync_documenting_note()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN
    SELECT DISTINCT x
      FROM unnest(ARRAY[
        CASE WHEN TG_OP <> 'INSERT' THEN OLD.appointment_id END,
        CASE WHEN TG_OP <> 'DELETE' THEN NEW.appointment_id END
      ]) AS x
     WHERE x IS NOT NULL
     ORDER BY x
  LOOP
    PERFORM 1 FROM public.appointments WHERE id = v_id FOR UPDATE;
    UPDATE public.appointments a
       SET documenting_note_id = public.documenting_note_id_for(v_id)
     WHERE a.id = v_id
       AND a.documenting_note_id IS DISTINCT FROM public.documenting_note_id_for(v_id);
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.patient_notes_sync_documenting_note() FROM PUBLIC;

CREATE TRIGGER patient_notes_sync_documenting_note_on_write
  AFTER INSERT OR DELETE OR UPDATE OF appointment_id, status, created_at
  ON public.patient_notes
  FOR EACH ROW EXECUTE FUNCTION public.patient_notes_sync_documenting_note();

-- Finish my day now finds signed-but-unconfirmed notes by asking the EMR ledger
-- for rows that are not confirmed, rather than reading every note. That is only
-- as good as the rule that every signed note has a ledger row, which the sign
-- trigger keeps and 20260825120000 backfilled once. Re-establish it here, the
-- same way, so a signed note that somehow has no row cannot fall out of the
-- end-of-day list. Nothing is changed for a note that already has one.
INSERT INTO public.emr_handoffs (
  note_id, physician_id, appointment_id, patient_id, status, document_hash
)
SELECT n.id, n.physician_id, n.appointment_id, n.patient_id, 'approved', n.content_hash
  FROM public.patient_notes n
 WHERE n.signed_at IS NOT NULL OR n.status = 'approved'
ON CONFLICT (note_id) DO NOTHING;

INSERT INTO public.emr_handoff_events (handoff_id, physician_id, status, document_hash)
SELECT h.id, h.physician_id, 'approved', h.document_hash
  FROM public.emr_handoffs h
 WHERE NOT EXISTS (
   SELECT 1 FROM public.emr_handoff_events e WHERE e.handoff_id = h.id
 );

-- The finish-day queries, one narrow partial index each. The screen reads only
-- unfinished work; an index that also held every finished row would be
-- scanned past them on each visit to the screen.
CREATE INDEX idx_appointments_undocumented_visits
  ON public.appointments (physician_id, scheduled_at DESC)
  WHERE documenting_note_id IS NULL
    AND status IN ('checked-in', 'in-room', 'with-provider', 'checkout', 'completed');

CREATE INDEX idx_patient_notes_physician_unsigned
  ON public.patient_notes (physician_id, created_at DESC)
  WHERE status IN ('draft', 'transcript_pending', 'soap_pending');

CREATE INDEX idx_emr_handoffs_physician_unconfirmed
  ON public.emr_handoffs (physician_id, created_at DESC)
  WHERE status <> 'export_confirmed';

COMMENT ON INDEX public.idx_appointments_undocumented_visits IS
  'Finish-my-day: visits that happened and have no documenting note, for one clinician, newest first.';
COMMENT ON INDEX public.idx_patient_notes_physician_unsigned IS
  'Finish-my-day: notes not yet signed.';
COMMENT ON INDEX public.idx_emr_handoffs_physician_unconfirmed IS
  'Finish-my-day: signed notes whose EMR handoff is not confirmed.';

-- ---------------------------------------------------------------------------
-- 3. Finish my day: an expired recording can be acknowledged once.
--
-- The retention purge marks an abandoned recording 'expired' and removes its
-- audio. The screen flagged it "Recording no longer available" forever: the
-- scribe offers recover / discard only for a live recording, so nothing the
-- clinician could do ever cleared the row. The clinician now acknowledges it,
-- once. The column can be set only on an expired recording.
-- ---------------------------------------------------------------------------

ALTER TABLE public.encounter_recordings
  ADD COLUMN expiry_acknowledged_at timestamptz;

ALTER TABLE public.encounter_recordings
  ADD CONSTRAINT encounter_recordings_expiry_ack_check
  CHECK (expiry_acknowledged_at IS NULL OR status = 'expired');

COMMENT ON COLUMN public.encounter_recordings.expiry_acknowledged_at IS
  'When the clinician acknowledged that this expired recording is gone. Only an expired recording can carry it.';

-- The unacknowledged expired rows are the only expired ones the screen reads.
CREATE INDEX idx_encounter_recordings_needing_action
  ON public.encounter_recordings (physician_id, updated_at DESC)
  WHERE status = 'recording' OR (status = 'expired' AND expiry_acknowledged_at IS NULL);

DROP INDEX public.idx_encounter_recordings_unfinished;

-- ---------------------------------------------------------------------------
-- 4. Follow-up tasks: a reminder made from a note keeps its patient and its
--    source, and cannot be born overdue.
--
-- (a) patient_id, source_note_id, source_note_version, source_quote, origin
--     and source_reconciled_at were editable through PATCH /data/tasks. One
--     UPDATE moved a note-derived task to another patient and set
--     source_note_version so it looked reconciled against a note nobody had
--     re-read. Those columns are now frozen on a task that has a source note.
--     The exceptions are the reconcile RPC (source_note_version and
--     source_reconciled_at, for that task only), a foreign-key action or other
--     SECURITY DEFINER function such as the patient merge (current_user
--     differs from session_user), and the removal of the row a value points
--     at (the note or patient no longer exists).
--
-- (b) The lifecycle guard checked a changed due date on UPDATE only, so a task
--     could be inserted already overdue. A past due date is now refused on
--     INSERT too; today is allowed.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.guard_task_lifecycle() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.due_date IS NOT NULL AND NEW.due_date < public.clinic_today() THEN
    RAISE EXCEPTION 'due date has passed in the clinic timezone' USING ERRCODE = '22023';
  END IF;
  -- An unchanged overdue date remains valid. Closing/reopening late work must
  -- never require falsifying when it was due.
  IF TG_OP = 'UPDATE' AND NEW.due_date IS DISTINCT FROM OLD.due_date
    AND NEW.due_date < public.clinic_today() THEN
    RAISE EXCEPTION 'due date has passed in the clinic timezone' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'UPDATE' AND
    (NEW.status IS DISTINCT FROM OLD.status OR NEW.closure_outcome IS DISTINCT FROM OLD.closure_outcome) THEN
    IF NEW.status IN ('completed','cancelled') AND NEW.closure_outcome IS NULL THEN
      RAISE EXCEPTION 'closing a reminder requires an outcome' USING ERRCODE = '22023';
    END IF;
    IF NEW.status IN ('pending','in-progress') AND (NEW.closure_outcome IS NOT NULL OR NEW.closure_note IS NOT NULL) THEN
      RAISE EXCEPTION 'an open reminder cannot carry a closure reason' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.status IN ('completed','cancelled') THEN
    RAISE EXCEPTION 'new reminders must start open' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.due_date IS DISTINCT FROM OLD.due_date) THEN
    -- Changing the work invalidates its old reminder acknowledgement/snooze.
    NEW.reminder_acknowledged_on := NULL;
    NEW.reminder_snoozed_until := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.guard_task_provenance() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_reconciling boolean := COALESCE(current_setting('app.reconciling_task', true), '') = NEW.id::text;
BEGIN
  IF OLD.source_note_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- A SECURITY DEFINER function (the patient merge) or a foreign-key action
  -- runs as another role than the one that connected; a request through the
  -- data API never does.
  IF current_user <> session_user THEN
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

CREATE TRIGGER tasks_guard_provenance BEFORE UPDATE ON public.tasks
FOR EACH ROW EXECUTE FUNCTION public.guard_task_provenance();

-- Same body as 0008. The only change is that the update is marked as the
-- sanctioned one for this task, and the mark is cleared straight after so
-- nothing later in the same transaction can ride it.
CREATE OR REPLACE FUNCTION public.reconcile_task_source(p_task_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_note_version integer;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT n.version INTO v_note_version
    FROM public.tasks t
    JOIN public.patient_notes n ON n.id = t.source_note_id
   WHERE t.id = p_task_id AND t.physician_id = v_actor;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'task not found' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.reconciling_task', p_task_id::text, true);

  -- The version is moved forward, not the flag cleared, so a LATER edit
  -- raises it again. Clearing a boolean would mark the task reconciled
  -- against every future version of the note as well as this one.
  UPDATE public.tasks
     SET source_note_version = v_note_version,
         source_reconciled_at = now()
   WHERE id = p_task_id AND physician_id = v_actor;

  PERFORM set_config('app.reconciling_task', '', true);

  RETURN jsonb_build_object('task_id', p_task_id, 'source_note_version', v_note_version);
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_task_source(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reconcile_task_source(uuid) TO authenticated;
