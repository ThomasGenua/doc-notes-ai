-- Behavioral Health / Collaborative Care Model tables

CREATE TABLE public.behavioral_screenings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    physician_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    screening_type text NOT NULL, -- phq9, gad7, audit_c
    responses jsonb NOT NULL DEFAULT '{}',
    total_score integer NOT NULL,
    severity text NOT NULL DEFAULT 'mild', -- mild, moderate, moderately_severe, severe
    status text NOT NULL DEFAULT 'active', -- active, improving, remission, resolved
    completed_at timestamptz DEFAULT now(),
    completed_by text DEFAULT 'patient',
    notes text,
    created_at timestamptz DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.behavioral_screenings TO authenticated;
GRANT ALL ON public.behavioral_screenings TO service_role;

ALTER TABLE public.behavioral_screenings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own behavioral screenings"
    ON public.behavioral_screenings FOR SELECT
    TO authenticated USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own behavioral screenings"
    ON public.behavioral_screenings FOR INSERT
    TO authenticated WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own behavioral screenings"
    ON public.behavioral_screenings FOR UPDATE
    TO authenticated USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own behavioral screenings"
    ON public.behavioral_screenings FOR DELETE
    TO authenticated USING (auth.uid() = physician_id);

-- BHM Caseload tracking
CREATE TABLE public.bhm_caseload (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    physician_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    care_manager_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    primary_condition text NOT NULL, -- depression, anxiety, substance_use, other
    enrollment_date timestamptz DEFAULT now(),
    status text NOT NULL DEFAULT 'enrolled', -- enrolled, active_treatment, improving, remission, discharged
    last_contact_date timestamptz,
    next_contact_due timestamptz,
    total_contact_minutes integer DEFAULT 0,
    psychiatric_consult_needed boolean DEFAULT false,
    created_at timestamptz DEFAULT now(),
    updated_at timestamptz DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.bhm_caseload TO authenticated;
GRANT ALL ON public.bhm_caseload TO service_role;

ALTER TABLE public.bhm_caseload ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own caseload"
    ON public.bhm_caseload FOR SELECT
    TO authenticated USING (auth.uid() = physician_id OR auth.uid() = care_manager_id);

CREATE POLICY "Physicians can insert their own caseload"
    ON public.bhm_caseload FOR INSERT
    TO authenticated WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own caseload"
    ON public.bhm_caseload FOR UPDATE
    TO authenticated USING (auth.uid() = physician_id OR auth.uid() = care_manager_id);

CREATE POLICY "Physicians can delete their own caseload"
    ON public.bhm_caseload FOR DELETE
    TO authenticated USING (auth.uid() = physician_id);

-- Psychiatric consultant reviews
CREATE TABLE public.psych_consult_reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    physician_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    consultant_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    caseload_id uuid REFERENCES public.bhm_caseload(id) ON DELETE SET NULL,
    review_date timestamptz DEFAULT now(),
    recommendation text,
    medication_adjustment text,
    follow_up_plan text,
    status text NOT NULL DEFAULT 'pending', -- pending, reviewed, implemented
    created_at timestamptz DEFAULT now(),
    updated_at timestamptz DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.psych_consult_reviews TO authenticated;
GRANT ALL ON public.psych_consult_reviews TO service_role;

ALTER TABLE public.psych_consult_reviews ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own consult reviews"
    ON public.psych_consult_reviews FOR SELECT
    TO authenticated USING (auth.uid() = physician_id OR auth.uid() = consultant_id);

CREATE POLICY "Physicians can insert their own consult reviews"
    ON public.psych_consult_reviews FOR INSERT
    TO authenticated WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own consult reviews"
    ON public.psych_consult_reviews FOR UPDATE
    TO authenticated USING (auth.uid() = physician_id OR auth.uid() = consultant_id);

CREATE POLICY "Physicians can delete their own consult reviews"
    ON public.psych_consult_reviews FOR DELETE
    TO authenticated USING (auth.uid() = physician_id);

-- Indexes
CREATE INDEX idx_behavioral_screenings_patient ON public.behavioral_screenings (patient_id);
CREATE INDEX idx_behavioral_screenings_completed ON public.behavioral_screenings (completed_at DESC);
CREATE INDEX idx_bhm_caseload_physician ON public.bhm_caseload (physician_id);
CREATE INDEX idx_bhm_caseload_care_manager ON public.bhm_caseload (care_manager_id);
CREATE INDEX idx_bhm_caseload_status ON public.bhm_caseload (status);
CREATE INDEX idx_psych_consult_reviews_patient ON public.psych_consult_reviews (patient_id);