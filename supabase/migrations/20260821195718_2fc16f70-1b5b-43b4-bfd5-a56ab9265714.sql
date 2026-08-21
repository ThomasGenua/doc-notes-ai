DROP POLICY IF EXISTS "Screenings viewable by authenticated users" ON public.sdoh_screenings;
DROP POLICY IF EXISTS "SDOH factors viewable by authenticated users" ON public.sdoh_factors;
DROP POLICY IF EXISTS "Referrals viewable by authenticated users" ON public.sdoh_referrals;

DROP POLICY IF EXISTS "Patients can view own SDOH screenings" ON public.sdoh_screenings;
DROP POLICY IF EXISTS "Patients can view own behavioral screenings" ON public.behavioral_screenings;

DROP POLICY IF EXISTS "Patients can insert own SDOH screenings" ON public.sdoh_screenings;
CREATE POLICY "Patients can insert own SDOH screenings"
ON public.sdoh_screenings FOR INSERT TO authenticated
WITH CHECK (
  completed_by = 'patient'
  AND patient_id = private.current_portal_patient_id()
);

DROP POLICY IF EXISTS "Patients can insert own behavioral screenings" ON public.behavioral_screenings;
CREATE POLICY "Patients can insert own behavioral screenings"
ON public.behavioral_screenings FOR INSERT TO authenticated
WITH CHECK (
  completed_by = 'patient'
  AND patient_id = private.current_portal_patient_id()
);