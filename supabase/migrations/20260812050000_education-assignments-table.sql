-- Patient education assignments move out of the browser.
--
-- src/components/medical/EducationAssignmentsView.tsx kept these in
-- localStorage under 'education_assignments_v1', and phiStorage.ts listed the
-- key as retained-and-exposed:
--
--   { key: 'education_assignments_v1', holds: 'patient names, diagnoses and
--     assigned handouts — the only copy' }
--
-- A row is a patient's name next to a diagnosis. That pairing is the plainest
-- form of health information there is — it does not need a chart around it to
-- identify someone as diabetic — and it sat readable from the developer console
-- on whatever workstation the clinician used, outside RLS, absent from the audit
-- trail, surviving sign-out.
--
-- It could not be purged at sign-out because it was the only copy. A table
-- removes that trade, and adds the thing the browser version could never have:
-- the assignment appears on the patient's chart rather than only in one
-- clinician's browser, so a colleague seeing the patient knows what they were
-- given.

CREATE TABLE IF NOT EXISTS public.education_assignments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    physician_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
    -- The handout, as shown. Free text rather than a foreign key into a
    -- catalogue: the catalogue is a hardcoded array in the component that
    -- changes with the app, and a row should still say what was handed over
    -- after the catalogue is edited.
    handout_title text NOT NULL,
    -- ICD-10 code the handout is indexed under, carried for reporting. Not a
    -- diagnosis of this patient — the handout's subject, which is why it is
    -- nullable and named for the handout rather than the patient.
    handout_code text,
    language text NOT NULL DEFAULT 'English',
    assigned_at timestamptz NOT NULL DEFAULT now(),
    -- Set when the patient confirms they have read it. Nullable because most
    -- never will, and an unacknowledged assignment is the normal case rather
    -- than an error.
    acknowledged_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.education_assignments IS
  'Patient education handouts assigned to a patient. Moved out of localStorage; see src/lib/phiStorage.ts.';

GRANT SELECT, INSERT, UPDATE, DELETE ON public.education_assignments TO authenticated;
GRANT ALL ON public.education_assignments TO service_role;

ALTER TABLE public.education_assignments ENABLE ROW LEVEL SECURITY;

-- Scoped through the patient rather than by physician_id, matching the other
-- per-patient clinical tables here: whoever holds the chart sees what the
-- patient was given, which is the point of moving it out of one browser.
-- physician_id records who assigned it and is ON DELETE SET NULL, because the
-- assignment outlives the clinician's account.
DROP POLICY IF EXISTS "Physicians can view education assignments for their patients" ON public.education_assignments;
CREATE POLICY "Physicians can view education assignments for their patients"
    ON public.education_assignments FOR SELECT
    TO authenticated USING (
      EXISTS (SELECT 1 FROM public.patients p
               WHERE p.id = education_assignments.patient_id AND p.physician_id = auth.uid())
    );

DROP POLICY IF EXISTS "Physicians can assign education to their patients" ON public.education_assignments;
CREATE POLICY "Physicians can assign education to their patients"
    ON public.education_assignments FOR INSERT
    TO authenticated WITH CHECK (
      EXISTS (SELECT 1 FROM public.patients p
               WHERE p.id = education_assignments.patient_id AND p.physician_id = auth.uid())
    );

DROP POLICY IF EXISTS "Physicians can update education assignments for their patients" ON public.education_assignments;
CREATE POLICY "Physicians can update education assignments for their patients"
    ON public.education_assignments FOR UPDATE
    TO authenticated USING (
      EXISTS (SELECT 1 FROM public.patients p
               WHERE p.id = education_assignments.patient_id AND p.physician_id = auth.uid())
    );

DROP POLICY IF EXISTS "Physicians can delete education assignments for their patients" ON public.education_assignments;
CREATE POLICY "Physicians can delete education assignments for their patients"
    ON public.education_assignments FOR DELETE
    TO authenticated USING (
      EXISTS (SELECT 1 FROM public.patients p
               WHERE p.id = education_assignments.patient_id AND p.physician_id = auth.uid())
    );

CREATE INDEX IF NOT EXISTS idx_education_assignments_patient
  ON public.education_assignments (patient_id, assigned_at DESC);

DROP TRIGGER IF EXISTS update_education_assignments_updated_at ON public.education_assignments;
CREATE TRIGGER update_education_assignments_updated_at
  BEFORE UPDATE ON public.education_assignments
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Audited. A name beside a diagnosis is health information, and a table added
-- after 20260728190000 attached the trigger by name has to opt in explicitly or
-- it is silently uncovered.
DROP TRIGGER IF EXISTS audit_education_assignments_changes ON public.education_assignments;
CREATE TRIGGER audit_education_assignments_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.education_assignments
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();
