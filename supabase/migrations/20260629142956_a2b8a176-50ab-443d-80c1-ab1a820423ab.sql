-- Fix overly permissive RLS policies on SDOH tables

-- sdoh_screenings
DROP POLICY IF EXISTS "Screenings editable by authenticated users" ON public.sdoh_screenings;

CREATE POLICY "Physicians can view their own screenings"
    ON public.sdoh_screenings FOR SELECT
    TO authenticated USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own screenings"
    ON public.sdoh_screenings FOR INSERT
    TO authenticated WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own screenings"
    ON public.sdoh_screenings FOR UPDATE
    TO authenticated USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own screenings"
    ON public.sdoh_screenings FOR DELETE
    TO authenticated USING (auth.uid() = physician_id);

-- sdoh_factors
DROP POLICY IF EXISTS "SDOH factors editable by authenticated users" ON public.sdoh_factors;

CREATE POLICY "Physicians can view patient SDOH factors"
    ON public.sdoh_factors FOR SELECT
    TO authenticated USING (
        EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid())
    );

CREATE POLICY "Physicians can insert patient SDOH factors"
    ON public.sdoh_factors FOR INSERT
    TO authenticated WITH CHECK (
        EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid())
    );

CREATE POLICY "Physicians can update patient SDOH factors"
    ON public.sdoh_factors FOR UPDATE
    TO authenticated USING (
        EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid())
    );

CREATE POLICY "Physicians can delete patient SDOH factors"
    ON public.sdoh_factors FOR DELETE
    TO authenticated USING (
        EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid())
    );

-- sdoh_referrals
DROP POLICY IF EXISTS "Referrals editable by authenticated users" ON public.sdoh_referrals;

CREATE POLICY "Physicians can view patient referrals"
    ON public.sdoh_referrals FOR SELECT
    TO authenticated USING (
        EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid())
    );

CREATE POLICY "Physicians can insert patient referrals"
    ON public.sdoh_referrals FOR INSERT
    TO authenticated WITH CHECK (
        EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid())
    );

CREATE POLICY "Physicians can update patient referrals"
    ON public.sdoh_referrals FOR UPDATE
    TO authenticated USING (
        EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid())
    );

CREATE POLICY "Physicians can delete patient referrals"
    ON public.sdoh_referrals FOR DELETE
    TO authenticated USING (
        EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid())
    );

-- community_resources
DROP POLICY IF EXISTS "Community resources editable by staff" ON public.community_resources;
DROP POLICY IF EXISTS "Community resources are viewable by authenticated users" ON public.community_resources;

CREATE POLICY "Community resources are viewable by authenticated users"
    ON public.community_resources FOR SELECT
    TO authenticated USING (true);

CREATE POLICY "Staff can modify community resources"
    ON public.community_resources FOR ALL
    TO authenticated 
    USING (private.has_role(auth.uid(), 'admin') OR private.has_role(auth.uid(), 'physician') OR private.has_role(auth.uid(), 'nurse') OR private.has_role(auth.uid(), 'medical_assistant'))
    WITH CHECK (private.has_role(auth.uid(), 'admin') OR private.has_role(auth.uid(), 'physician') OR private.has_role(auth.uid(), 'nurse') OR private.has_role(auth.uid(), 'medical_assistant'));