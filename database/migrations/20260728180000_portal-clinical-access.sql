-- Gives portal patients read access to their own clinical record, and the
-- narrow write access the portal's self-service features need.
--
-- Everything resolves through private.current_portal_patient_id() (added in
-- the previous migration), which maps the caller to exactly one patient via
-- the unique patient_portal_accounts.email and honours is_active. For a
-- physician the helper returns NULL, and `column = NULL` is NULL rather than
-- true, so none of these policies widen physician access. Policies are OR'd,
-- so existing physician policies are unaffected.
--
-- Lab results are deliberately NOT released automatically — see below.

-- intake_forms is a physician-owned template table with no patient_id, so the
-- patient is matched via their owning physician instead.
CREATE OR REPLACE FUNCTION private.current_portal_physician_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.physician_id
  FROM public.patients p
  WHERE p.id = private.current_portal_patient_id()
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION private.current_portal_physician_id() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Lab results: physician-gated release
-- ---------------------------------------------------------------------------
-- Results must not reach the patient before the ordering physician has seen
-- them; an abnormal result surfacing in the portal unreviewed is a patient
-- safety problem. The flag defaults to false, so no existing result is
-- retroactively exposed by this migration.

ALTER TABLE public.lab_results
  ADD COLUMN IF NOT EXISTS released_to_patient BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.lab_results
  ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_lab_results_patient_released
  ON public.lab_results(patient_id, released_to_patient);

DROP POLICY IF EXISTS "Patients can view released lab results" ON public.lab_results;
CREATE POLICY "Patients can view released lab results"
ON public.lab_results FOR SELECT
TO authenticated
USING (
  released_to_patient = true
  AND patient_id = private.current_portal_patient_id()
);

-- ---------------------------------------------------------------------------
-- Read-only clinical record
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "Patients can view their own prescriptions" ON public.prescriptions;
CREATE POLICY "Patients can view their own prescriptions"
ON public.prescriptions FOR SELECT TO authenticated
USING (patient_id = private.current_portal_patient_id());

DROP POLICY IF EXISTS "Patients can view their own appointments" ON public.appointments;
CREATE POLICY "Patients can view their own appointments"
ON public.appointments FOR SELECT TO authenticated
USING (patient_id = private.current_portal_patient_id());

DROP POLICY IF EXISTS "Patients can view their own immunizations" ON public.immunizations;
CREATE POLICY "Patients can view their own immunizations"
ON public.immunizations FOR SELECT TO authenticated
USING (patient_id = private.current_portal_patient_id());

DROP POLICY IF EXISTS "Patients can view their own problems" ON public.patient_problems;
CREATE POLICY "Patients can view their own problems"
ON public.patient_problems FOR SELECT TO authenticated
USING (patient_id = private.current_portal_patient_id());

DROP POLICY IF EXISTS "Patients can view their own vitals" ON public.vitals;
CREATE POLICY "Patients can view their own vitals"
ON public.vitals FOR SELECT TO authenticated
USING (patient_id = private.current_portal_patient_id());

DROP POLICY IF EXISTS "Patients can view their own behavioral screenings" ON public.behavioral_screenings;
CREATE POLICY "Patients can view their own behavioral screenings"
ON public.behavioral_screenings FOR SELECT TO authenticated
USING (patient_id = private.current_portal_patient_id());

DROP POLICY IF EXISTS "Patients can view their own sdoh screenings" ON public.sdoh_screenings;
CREATE POLICY "Patients can view their own sdoh screenings"
ON public.sdoh_screenings FOR SELECT TO authenticated
USING (patient_id = private.current_portal_patient_id());

DROP POLICY IF EXISTS "Patients can view their own feedback" ON public.patient_feedback;
CREATE POLICY "Patients can view their own feedback"
ON public.patient_feedback FOR SELECT TO authenticated
USING (patient_id = private.current_portal_patient_id());

-- Active intake form templates published by the patient's own physician.
DROP POLICY IF EXISTS "Patients can view their physician's active intake forms" ON public.intake_forms;
CREATE POLICY "Patients can view their physician's active intake forms"
ON public.intake_forms FOR SELECT TO authenticated
USING (
  is_active = true
  AND physician_id = private.current_portal_physician_id()
);

DROP POLICY IF EXISTS "Patients can view their own intake responses" ON public.intake_responses;
CREATE POLICY "Patients can view their own intake responses"
ON public.intake_responses FOR SELECT TO authenticated
USING (patient_id = private.current_portal_patient_id());

-- ---------------------------------------------------------------------------
-- Patient-initiated writes
-- ---------------------------------------------------------------------------

-- Replaces "Authenticated users can create responses", which allowed ANY
-- authenticated user to insert an intake response against ANY form for ANY
-- patient. The portal is the only writer of this table, so narrowing it to
-- the caller's own patient record costs nothing.
DROP POLICY IF EXISTS "Authenticated users can create responses" ON public.intake_responses;
DROP POLICY IF EXISTS "Anyone can create responses" ON public.intake_responses;
DROP POLICY IF EXISTS "Patients can submit their own intake responses" ON public.intake_responses;
CREATE POLICY "Patients can submit their own intake responses"
ON public.intake_responses FOR INSERT TO authenticated
WITH CHECK (patient_id = private.current_portal_patient_id());

-- The portal saves drafts before final submission, so it needs UPDATE on rows
-- it owns; the existing physician UPDATE policy remains alongside this.
DROP POLICY IF EXISTS "Patients can update their own intake responses" ON public.intake_responses;
CREATE POLICY "Patients can update their own intake responses"
ON public.intake_responses FOR UPDATE TO authenticated
USING (patient_id = private.current_portal_patient_id())
WITH CHECK (patient_id = private.current_portal_patient_id());

-- Self-scheduling. Pinning physician_id as well stops a patient booking into
-- another practice's calendar.
DROP POLICY IF EXISTS "Patients can request their own appointments" ON public.appointments;
CREATE POLICY "Patients can request their own appointments"
ON public.appointments FOR INSERT TO authenticated
WITH CHECK (
  patient_id = private.current_portal_patient_id()
  AND physician_id = private.current_portal_physician_id()
);

DROP POLICY IF EXISTS "Patients can submit their own feedback" ON public.patient_feedback;
CREATE POLICY "Patients can submit their own feedback"
ON public.patient_feedback FOR INSERT TO authenticated
WITH CHECK (patient_id = private.current_portal_patient_id());
