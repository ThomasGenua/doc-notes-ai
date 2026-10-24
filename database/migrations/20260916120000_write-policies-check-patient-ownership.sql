-- Two write-side gaps in the physician policies, found by reading every
-- surviving policy after all drops and replacements.
--
-- 1. Per-patient clinical rows checked only `auth.uid() = physician_id` on
--    INSERT, and their UPDATE policies had no WITH CHECK at all (which in
--    Postgres means "same as USING", i.e. also only physician_id). patient_id
--    was never constrained. So physician A could file a note, prescription,
--    vital, lab result, immunization, document, appointment or portal message
--    with patient_id pointing at physician B's patient. The portal policies
--    (patient_id = private.current_portal_patient_id()) then showed A's row
--    to that patient, and audit_phi_change() filed it under A, so B never saw
--    it. patient_ai_consent_events and patient_payments already did this
--    right; this brings the rest into line.
--
--    NULL patient_id stays allowed where the column is nullable: an
--    appointment for a walk-in has no chart yet.
--
--    prescriptions has no physician UPDATE policy at all and none is added
--    here — that would widen access, and widening is not this migration's job.
--
-- 2. practice_members let any user INSERT themselves as `owner` of ANY
--    practice: `user_id = auth.uid() AND role = 'owner'` with practice_id
--    unconstrained. practices' own INSERT was tightened to
--    `created_by = auth.uid()` (20260814093000) but this side was not, and
--    is_practice_admin() only reads practice_members. One row and the caller
--    passes every practice_members EXISTS policy (consent_forms,
--    patient_feedback, provider_messages, task_templates, vaccine_lots), can
--    update the practice and remove its real members. Self-enrolment as owner
--    is now limited to a practice the caller created.
--
-- The app-layer registry (server/src/authz/policies.ts, writesOwnPatient)
-- carries the same predicate so the API refuses before these have to.

-- ---------------------------------------------------------------- helper

-- The predicate, once. STABLE and SECURITY INVOKER: it reads patients under
-- the caller's own policies, which is exactly the question being asked.
CREATE OR REPLACE FUNCTION public.patient_is_null_or_owned(p_patient_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT p_patient_id IS NULL OR EXISTS (
    SELECT 1 FROM public.patients pt
     WHERE pt.id = p_patient_id AND pt.physician_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------- patient_notes

DROP POLICY IF EXISTS "Physicians can insert their own notes" ON public.patient_notes;
CREATE POLICY "Physicians can insert their own notes"
  ON public.patient_notes FOR INSERT
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

DROP POLICY IF EXISTS "Physicians can update their own notes" ON public.patient_notes;
CREATE POLICY "Physicians can update their own notes"
  ON public.patient_notes FOR UPDATE
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

-- ---------------------------------------------------------- prescriptions

DROP POLICY IF EXISTS "Physicians can insert their own prescriptions" ON public.prescriptions;
CREATE POLICY "Physicians can insert their own prescriptions"
  ON public.prescriptions FOR INSERT
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

-- ------------------------------------------------------------ lab_results

DROP POLICY IF EXISTS "Physicians can insert their own lab results" ON public.lab_results;
CREATE POLICY "Physicians can insert their own lab results"
  ON public.lab_results FOR INSERT
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

DROP POLICY IF EXISTS "Physicians can update their own lab results" ON public.lab_results;
CREATE POLICY "Physicians can update their own lab results"
  ON public.lab_results FOR UPDATE
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

-- ------------------------------------------------------------- lab_orders

DROP POLICY IF EXISTS "Users can create lab orders" ON public.lab_orders;
CREATE POLICY "Users can create lab orders"
  ON public.lab_orders FOR INSERT
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

DROP POLICY IF EXISTS "Users can update their own lab orders" ON public.lab_orders;
CREATE POLICY "Users can update their own lab orders"
  ON public.lab_orders FOR UPDATE
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

-- ----------------------------------------------------------------- vitals

DROP POLICY IF EXISTS "Physicians can insert their own vitals" ON public.vitals;
CREATE POLICY "Physicians can insert their own vitals"
  ON public.vitals FOR INSERT
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

DROP POLICY IF EXISTS "Physicians can update their own vitals" ON public.vitals;
CREATE POLICY "Physicians can update their own vitals"
  ON public.vitals FOR UPDATE
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

-- ---------------------------------------------------------- immunizations

DROP POLICY IF EXISTS "Physicians can insert their own immunizations" ON public.immunizations;
CREATE POLICY "Physicians can insert their own immunizations"
  ON public.immunizations FOR INSERT
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

DROP POLICY IF EXISTS "Physicians can update their own immunizations" ON public.immunizations;
CREATE POLICY "Physicians can update their own immunizations"
  ON public.immunizations FOR UPDATE
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

-- ------------------------------------------------------ patient_documents

DROP POLICY IF EXISTS "Physicians can insert their own documents" ON public.patient_documents;
CREATE POLICY "Physicians can insert their own documents"
  ON public.patient_documents FOR INSERT
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

DROP POLICY IF EXISTS "Physicians can update their own documents" ON public.patient_documents;
CREATE POLICY "Physicians can update their own documents"
  ON public.patient_documents FOR UPDATE
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

-- ------------------------------------------------------- patient_problems

DROP POLICY IF EXISTS "Physicians can insert their own patient problems" ON public.patient_problems;
CREATE POLICY "Physicians can insert their own patient problems"
  ON public.patient_problems FOR INSERT
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

DROP POLICY IF EXISTS "Physicians can update their own patient problems" ON public.patient_problems;
CREATE POLICY "Physicians can update their own patient problems"
  ON public.patient_problems FOR UPDATE
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

-- ----------------------------------------------------------- appointments
-- The patient-side policy ("Patients can request their own appointments")
-- is untouched; permissive policies OR together, so self-scheduling keeps
-- working through its own rule.

DROP POLICY IF EXISTS "Physicians can insert their own appointments" ON public.appointments;
CREATE POLICY "Physicians can insert their own appointments"
  ON public.appointments FOR INSERT
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

DROP POLICY IF EXISTS "Physicians can update their own appointments" ON public.appointments;
CREATE POLICY "Physicians can update their own appointments"
  ON public.appointments FOR UPDATE
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

-- -------------------------------------------------------- portal_messages
-- The patient-side policies are untouched for the same reason.

DROP POLICY IF EXISTS "Physicians can insert messages" ON public.portal_messages;
CREATE POLICY "Physicians can insert messages"
  ON public.portal_messages FOR INSERT
  WITH CHECK (
    auth.uid() = physician_id
    AND sender_type = 'physician'
    AND public.patient_is_null_or_owned(patient_id)
  );

DROP POLICY IF EXISTS "Physicians can update messages (mark read)" ON public.portal_messages;
CREATE POLICY "Physicians can update messages (mark read)"
  ON public.portal_messages FOR UPDATE
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id AND public.patient_is_null_or_owned(patient_id));

-- ------------------------------------------------------- practice_members

DROP POLICY IF EXISTS "Admins can manage practice members" ON public.practice_members;
CREATE POLICY "Admins can manage practice members"
  ON public.practice_members FOR INSERT
  WITH CHECK (
    -- Moved to the private schema in 20260603175244; the original policy
    -- still works because it binds the function by OID, a fresh reference
    -- has to name the schema.
    private.is_practice_admin(auth.uid(), practice_id)
    OR (
      user_id = auth.uid()
      AND role = 'owner'
      AND EXISTS (
        SELECT 1 FROM public.practices pr
         WHERE pr.id = practice_members.practice_id
           AND pr.created_by = auth.uid()
      )
    )
  );

-- ---------------------------------------------------------------- indexes
-- The cron briefs read vitals and notes per patient per appointment
-- (server/src/cron/routes.ts), and on-demand triage lists a physician's
-- untriaged messages (clinical/triage-message.ts); none of these had an
-- index on the column they filter by.

CREATE INDEX IF NOT EXISTS vitals_patient_recorded_idx
  ON public.vitals (patient_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS patient_notes_patient_created_idx
  ON public.patient_notes (patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS portal_messages_physician_untriaged_idx
  ON public.portal_messages (physician_id, created_at)
  WHERE sender_type = 'patient' AND triaged_at IS NULL;
