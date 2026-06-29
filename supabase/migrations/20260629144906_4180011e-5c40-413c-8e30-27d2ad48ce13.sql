
-- Allow patients to submit their own SDOH and behavioral screenings from the portal
CREATE POLICY "Patients can insert own SDOH screenings"
ON public.sdoh_screenings
FOR INSERT
TO authenticated
WITH CHECK (
  completed_by = 'patient'
  AND EXISTS (
    SELECT 1 FROM public.patients p
    JOIN auth.users u ON u.email = p.email
    WHERE p.id = sdoh_screenings.patient_id AND u.id = auth.uid()
  )
);

CREATE POLICY "Patients can view own SDOH screenings"
ON public.sdoh_screenings
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.patients p
    JOIN auth.users u ON u.email = p.email
    WHERE p.id = sdoh_screenings.patient_id AND u.id = auth.uid()
  )
);

CREATE POLICY "Patients can insert own behavioral screenings"
ON public.behavioral_screenings
FOR INSERT
TO authenticated
WITH CHECK (
  completed_by = 'patient'
  AND EXISTS (
    SELECT 1 FROM public.patients p
    JOIN auth.users u ON u.email = p.email
    WHERE p.id = behavioral_screenings.patient_id AND u.id = auth.uid()
  )
);

CREATE POLICY "Patients can view own behavioral screenings"
ON public.behavioral_screenings
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.patients p
    JOIN auth.users u ON u.email = p.email
    WHERE p.id = behavioral_screenings.patient_id AND u.id = auth.uid()
  )
);
