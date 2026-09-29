-- Merging a duplicate chart into the one to keep failed for every real
-- duplicate. merge_patients -> reassign_patient_foreign_keys moves patient_id
-- in every referencing table, and a real chart holds rows that database
-- triggers will not let anyone re-point: a vitals reading ("vitals
-- measurements are immutable"), a signed note ("signed notes cannot be
-- changed"), dictation on a note, a form draft, a submitted OHIP claim, and
-- notes / recordings whose visit still belongs to the other chart.
--
-- The protections stay. What changes is one narrow, tested exception: while a
-- merge is running, and only for that exact pair of charts owned by the same
-- physician, a patient_id may move from the duplicate to the chart being kept
-- provided nothing else in the same UPDATE changes. A signed note keeps its
-- text, status, signer, signed_at and content_hash; the hash is the one
-- computed at signing and is deliberately not recomputed.

-- ---------------------------------------------------------------------------
-- 1. The exception: a transaction-local flag naming the pair, and one helper
--    every guarded trigger asks.
-- ---------------------------------------------------------------------------

-- True only while reassign_patient_foreign_keys(keep, duplicate) is running for
-- exactly (duplicate -> keep), both charts belong to one physician, and (when there
-- is an actor) that physician is the actor. Anything else — no flag, another
-- pair, the pair reversed, a patient of another physician — is false.
CREATE OR REPLACE FUNCTION public.patient_merge_reparenting(p_from uuid, p_to uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  -- COALESCE: with the flag never set, current_setting() is NULL and a NULL
  -- here would read as "unknown" to a caller that negates it.
  SELECT COALESCE(
    p_from IS NOT NULL
    AND p_to IS NOT NULL
    AND p_from <> p_to
    AND current_setting('app.merging_patients', true) = p_from::text || '>' || p_to::text
    AND (
      SELECT count(*) = 2 AND count(DISTINCT physician_id) = 1
             AND (auth.uid() IS NULL OR bool_and(physician_id = auth.uid()))
        FROM public.patients
       WHERE id IN (p_from, p_to)
    ),
    false
  );
$$;

-- The same question for a whole row: the merge is the only thing allowed to
-- change patient_id, and it changes nothing else. p_ignore lists bookkeeping
-- columns a trigger or the row's own updated_at handling may already have
-- touched by the time the guard runs.
CREATE OR REPLACE FUNCTION public.patient_merge_reparents_only(
  p_old jsonb,
  p_new jsonb,
  p_ignore text[] DEFAULT ARRAY['updated_at']
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    public.patient_merge_reparenting(
      NULLIF(p_old ->> 'patient_id', '')::uuid,
      NULLIF(p_new ->> 'patient_id', '')::uuid
    )
    AND (p_old - 'patient_id' - p_ignore) = (p_new - 'patient_id' - p_ignore),
    false
  );
$$;

-- ---------------------------------------------------------------------------
-- 2. The reassignment: sets the flag for its duration, moves rows in an order
--    the encounter-identity triggers accept, and clears the flag again.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.reassign_patient_foreign_keys(p_keep uuid, p_duplicate uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  r record;
  v_moved int := 0;
  v_this int := 0;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_keep = p_duplicate THEN
    RAISE EXCEPTION 'cannot merge a patient into themselves' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.patients WHERE id = p_keep AND physician_id = v_actor
  ) OR NOT EXISTS (
    SELECT 1 FROM public.patients WHERE id = p_duplicate AND physician_id = v_actor
  ) THEN
    RAISE EXCEPTION 'both patients must belong to you' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.patients WHERE id IN (p_keep, p_duplicate) AND legal_hold
  ) THEN
    RAISE EXCEPTION 'a patient on legal hold cannot be merged' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.merging_patients', p_duplicate::text || '>' || p_keep::text, true);

  -- Order matters. A note or recording filed on a visit must agree with that
  -- visit's patient (enforce_encounter_patient_identity), so the visits move
  -- first, then the notes and recordings, then everything else — dictation
  -- included, whose own identity check compares against the note.
  FOR r IN
    SELECT nsp, tbl, col
      FROM (
        SELECT n.nspname AS nsp, c.relname AS tbl, a.attname AS col
          FROM pg_constraint con
          JOIN pg_class c ON c.oid = con.conrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
          JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
         WHERE con.contype = 'f'
           AND con.confrelid = 'public.patients'::regclass
           AND n.nspname = 'public'
           AND array_length(con.conkey, 1) = 1
           AND c.relname <> 'patients'
        UNION
        -- Clinical tables that carry a patient_id without a foreign key (the
        -- chart is archived, never deleted, so none was declared). Left out,
        -- a referral or care plan would stay on the archived duplicate.
        SELECT n.nspname, c.relname, a.attname
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'patient_id'
                             AND NOT a.attisdropped AND a.atttypid = 'uuid'::regtype
         WHERE n.nspname = 'public'
           AND c.relkind = 'r'
           AND c.relname = ANY (ARRAY[
             'appointment_briefs', 'appointment_reminders', 'care_plans', 'cds_rule_fires',
             'clinical_alerts', 'custom_form_submissions', 'disease_flowsheets',
             'medication_reconciliations', 'order_set_fires', 'patient_risk_scores',
             'payment_plans', 'prior_authorizations', 'recall_list', 'referrals'
           ])
      ) t
     ORDER BY CASE tbl
                WHEN 'appointments' THEN 1
                WHEN 'patient_notes' THEN 2
                WHEN 'encounter_recordings' THEN 2
                ELSE 3
              END,
              tbl
  LOOP
    BEGIN
      EXECUTE format(
        'UPDATE %I.%I SET %I = $1 WHERE %I = $2',
        r.nsp, r.tbl, r.col, r.col
      ) USING p_keep, p_duplicate;
      GET DIAGNOSTICS v_this = ROW_COUNT;
      v_moved := v_moved + v_this;
    EXCEPTION WHEN unique_violation THEN
      NULL;
    END;
  END LOOP;

  PERFORM set_config('app.merging_patients', '', true);

  RETURN v_moved;
END;
$$;

REVOKE ALL ON FUNCTION public.reassign_patient_foreign_keys(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reassign_patient_foreign_keys(uuid, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. The guarded triggers. Each keeps every existing rule verbatim; the only
--    addition is the merge exception described above.
-- ---------------------------------------------------------------------------

-- Vitals: measurements stay append-only. A patient_id may move during a merge.
CREATE OR REPLACE FUNCTION public.prevent_vitals_measurement_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id
     AND public.patient_merge_reparents_only(to_jsonb(OLD), to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;

  IF NEW.blood_pressure_systolic IS DISTINCT FROM OLD.blood_pressure_systolic
     OR NEW.blood_pressure_diastolic IS DISTINCT FROM OLD.blood_pressure_diastolic
     OR NEW.heart_rate IS DISTINCT FROM OLD.heart_rate
     OR NEW.temperature IS DISTINCT FROM OLD.temperature
     OR NEW.weight IS DISTINCT FROM OLD.weight
     OR NEW.height IS DISTINCT FROM OLD.height
     OR NEW.oxygen_saturation IS DISTINCT FROM OLD.oxygen_saturation
     OR NEW.respiratory_rate IS DISTINCT FROM OLD.respiratory_rate
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
     OR NEW.recorded_at IS DISTINCT FROM OLD.recorded_at THEN
    RAISE EXCEPTION 'vitals measurements are immutable; insert a correction row'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- Notes: a signed note still cannot change. Under a merge the chart it is
-- filed under may move; the content hash is checked as if the note were still
-- on its old chart (patient_id is one of the hashed fields), and the stored
-- hash, status, signer and signed_at are kept exactly as signed.
CREATE OR REPLACE FUNCTION public.enforce_patient_note_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_signed boolean;
  v_hash text;
  v_reparent boolean := false;
  v_probe public.patient_notes;
  v_probe_hash text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD.signed_at IS NOT NULL OR OLD.status = 'approved')
       AND NOT public.destructive_purge_allowed() THEN
      RAISE EXCEPTION 'signed notes cannot be deleted'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  v_hash := public.patient_note_content_hash(NEW);
  NEW.content_hash := v_hash;

  IF TG_OP = 'INSERT' THEN
    IF NEW.version IS NULL OR NEW.version < 1 THEN
      NEW.version := 1;
    END IF;
    IF NEW.status = 'approved' THEN
      NEW.signed_at := COALESCE(NEW.signed_at, now());
      NEW.signed_by := COALESCE(NEW.signed_by, auth.uid(), NEW.physician_id);
    END IF;
    RETURN NEW;
  END IF;

  -- Optimistic concurrency: the client must send the version it loaded.
  -- An UPDATE that omits version keeps OLD.version, which matches and bumps.
  -- An UPDATE that sends a stale number is a conflict.
  IF NEW.version IS DISTINCT FROM OLD.version THEN
    RAISE EXCEPTION 'note version conflict'
      USING ERRCODE = '40001';
  END IF;
  NEW.version := OLD.version + 1;

  v_signed := OLD.signed_at IS NOT NULL OR OLD.status = 'approved';

  IF v_signed THEN
    -- The merge exception: only patient_id differs, and only for the pair
    -- being merged. version and content_hash are the bookkeeping this trigger
    -- has just written itself.
    IF NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
      v_reparent := public.patient_merge_reparents_only(
        to_jsonb(OLD), to_jsonb(NEW), ARRAY['updated_at', 'version', 'content_hash']
      );
    END IF;

    v_probe := NEW;
    IF v_reparent THEN
      v_probe.patient_id := OLD.patient_id;
    END IF;
    v_probe_hash := public.patient_note_content_hash(v_probe);

    IF v_probe_hash IS DISTINCT FROM public.patient_note_content_hash(OLD)
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.signed_at IS DISTINCT FROM OLD.signed_at
       OR NEW.signed_by IS DISTINCT FROM OLD.signed_by
       OR NEW.physician_id IS DISTINCT FROM OLD.physician_id
       OR (NEW.patient_id IS DISTINCT FROM OLD.patient_id AND NOT v_reparent)
       OR NEW.appointment_id IS DISTINCT FROM OLD.appointment_id THEN
      RAISE EXCEPTION 'signed notes cannot be changed'
        USING ERRCODE = '42501';
    END IF;
    NEW.signed_at := OLD.signed_at;
    NEW.signed_by := OLD.signed_by;
    NEW.content_hash := OLD.content_hash;
    NEW.status := OLD.status;
    RETURN NEW;
  END IF;

  IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
    NEW.signed_at := now();
    NEW.signed_by := COALESCE(auth.uid(), NEW.physician_id);
    NEW.content_hash := v_hash;
  END IF;

  RETURN NEW;
END;
$$;

-- Dictation: what was dictated stays; the chart it belongs to may move with
-- its note.
CREATE OR REPLACE FUNCTION public.freeze_supplement_content()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id
     AND public.patient_merge_reparents_only(to_jsonb(OLD), to_jsonb(NEW), ARRAY[]::text[]) THEN
    RETURN NEW;
  END IF;

  IF NEW.body IS DISTINCT FROM OLD.body
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.note_id IS DISTINCT FROM OLD.note_id
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    RAISE EXCEPTION 'a supplement is what was dictated; only applied_at may change'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

-- Form drafts: still tied to one template and never moved to another person's
-- chart — except by a merge of the two charts.
CREATE OR REPLACE FUNCTION public.enforce_form_draft_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version IS NULL OR NEW.version < 1 THEN
      NEW.version := 1;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.version IS DISTINCT FROM OLD.version THEN
    RAISE EXCEPTION 'form draft version conflict'
      USING ERRCODE = '40001',
            HINT = 'Reload the draft; someone else has changed it since you loaded it.';
  END IF;

  NEW.version := OLD.version + 1;
  NEW.updated_at := now();

  -- The patient a draft is for does not change. Moving one between charts
  -- would carry its answers and its evidence to a different person.
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id
     AND NOT public.patient_merge_reparents_only(
           to_jsonb(OLD), to_jsonb(NEW), ARRAY['updated_at', 'version']
         ) THEN
    RAISE EXCEPTION 'a form draft cannot be moved to another patient'
      USING ERRCODE = '22023';
  END IF;

  -- Nor does the shape it was answering.
  IF NEW.template_snapshot IS DISTINCT FROM OLD.template_snapshot
     OR NEW.template_version IS DISTINCT FROM OLD.template_version THEN
    RAISE EXCEPTION 'a form draft answers the template it was started from'
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

-- OHIP claims: a claim named by a generated file stays frozen; the chart it is
-- filed under may move in a merge (health number, DOB, items are untouched).
CREATE OR REPLACE FUNCTION public.ohip_claim_guard_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_reparent boolean := false;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'draft'     AND NEW.status = 'ready')     OR
      (OLD.status = 'ready'     AND NEW.status = 'draft')     OR
      (OLD.status = 'ready'     AND NEW.status = 'batched')   OR
      (OLD.status = 'batched'   AND NEW.status = 'submitted') OR
      (OLD.status = 'submitted' AND NEW.status = 'paid')      OR
      (OLD.status = 'submitted' AND NEW.status = 'rejected')  OR
      (OLD.status = 'rejected'  AND NEW.status = 'draft')
    ) THEN
      RAISE EXCEPTION 'ohip_claims: % → % is not an allowed transition', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    v_reparent := public.patient_merge_reparents_only(to_jsonb(OLD), to_jsonb(NEW));
  END IF;

  -- Frozen content once a generated file has named this claim. The check is
  -- on OLD.status so the same UPDATE cannot both leave 'batched' and edit.
  IF OLD.status IN ('batched', 'submitted', 'paid') AND (
       (NEW.patient_id               IS DISTINCT FROM OLD.patient_id AND NOT v_reparent) OR
       NEW.note_id                   IS DISTINCT FROM OLD.note_id OR
       NEW.health_number             IS DISTINCT FROM OLD.health_number OR
       NEW.version_code              IS DISTINCT FROM OLD.version_code OR
       NEW.patient_dob               IS DISTINCT FROM OLD.patient_dob OR
       NEW.payment_program           IS DISTINCT FROM OLD.payment_program OR
       NEW.payee                     IS DISTINCT FROM OLD.payee OR
       NEW.referring_provider_number IS DISTINCT FROM OLD.referring_provider_number OR
       NEW.facility_number           IS DISTINCT FROM OLD.facility_number OR
       NEW.admission_date            IS DISTINCT FROM OLD.admission_date OR
       NEW.service_location          IS DISTINCT FROM OLD.service_location OR
       NEW.items                     IS DISTINCT FROM OLD.items
     ) THEN
    RAISE EXCEPTION 'ohip_claims: a claim named by a generated file cannot be edited'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$;

-- Appointments: an overlap check is about the time slot. Re-pointing a visit
-- at the chart being kept does not change the slot, so a merge does not fail
-- on a booking that already overlapped under an override.
CREATE OR REPLACE FUNCTION public.enforce_appointment_conflict()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.patient_id IS DISTINCT FROM OLD.patient_id
     AND public.patient_merge_reparents_only(to_jsonb(OLD), to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;

  IF NEW.status IN ('cancelled', 'no-show') OR NEW.overlap_override THEN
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
-- 4. A visit belongs to one patient once it has started.
--
--    Notes, recordings, dictation and EMR hand-offs are filed against a visit
--    and carry its patient. Changing appointments.patient_id after the patient
--    has been checked in, or once a note or recording references the visit,
--    would either fail an identity check further down or, worse, quietly file
--    an encounter under a different person. Refused with 55000 (the API
--    reports it as 409); a merge of the two charts is the one exception, and a
--    purge-time SET NULL from deleting the chart is not a re-pointing.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.refuse_started_visit_patient_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.patient_id IS NOT DISTINCT FROM OLD.patient_id THEN
    RETURN NEW;
  END IF;
  IF public.patient_merge_reparenting(OLD.patient_id, NEW.patient_id) THEN
    RETURN NEW;
  END IF;
  IF NEW.patient_id IS NULL AND public.destructive_purge_allowed() THEN
    RETURN NEW;
  END IF;

  IF OLD.status IN ('checked-in', 'in-room', 'with-provider', 'checkout', 'completed')
     OR OLD.checked_in_at IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.patient_notes WHERE appointment_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.encounter_recordings WHERE appointment_id = OLD.id) THEN
    RAISE EXCEPTION 'this visit has started or has documentation filed against it and cannot be moved to another patient'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.refuse_started_visit_patient_change() FROM PUBLIC;

DROP TRIGGER IF EXISTS appointments_patient_change_guard ON public.appointments;
CREATE TRIGGER appointments_patient_change_guard
  BEFORE UPDATE OF patient_id ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.refuse_started_visit_patient_change();

COMMENT ON FUNCTION public.patient_merge_reparenting(uuid, uuid) IS
  'True only while a merge of exactly this duplicate into this kept chart is running (app.merging_patients) and both charts belong to one physician. The single exception the record-integrity triggers make for a patient_id change.';
