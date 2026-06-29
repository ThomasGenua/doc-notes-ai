CREATE TABLE public.community_resources (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    category text NOT NULL,
    description text,
    address text,
    city text,
    state text,
    zip_code text,
    phone text,
    website text,
    email text,
    eligibility_criteria text,
    is_active boolean DEFAULT true,
    created_at timestamptz DEFAULT now(),
    updated_at timestamptz DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.community_resources TO authenticated;
GRANT ALL ON public.community_resources TO service_role;

ALTER TABLE public.community_resources ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Community resources are viewable by authenticated users"
    ON public.community_resources FOR SELECT
    TO authenticated USING (true);

CREATE POLICY "Community resources editable by staff"
    ON public.community_resources FOR ALL
    TO authenticated USING (true);

CREATE TABLE public.sdoh_screenings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    physician_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    screening_type text NOT NULL DEFAULT 'prapare',
    responses jsonb NOT NULL DEFAULT '{}',
    total_score integer,
    risk_level text,
    completed_at timestamptz DEFAULT now(),
    completed_by text DEFAULT 'patient',
    notes text,
    created_at timestamptz DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.sdoh_screenings TO authenticated;
GRANT ALL ON public.sdoh_screenings TO service_role;

ALTER TABLE public.sdoh_screenings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Screenings viewable by authenticated users"
    ON public.sdoh_screenings FOR SELECT
    TO authenticated USING (true);

CREATE POLICY "Screenings editable by authenticated users"
    ON public.sdoh_screenings FOR ALL
    TO authenticated USING (true);

CREATE TABLE public.sdoh_factors (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    factor_type text NOT NULL,
    severity text NOT NULL DEFAULT 'moderate',
    status text NOT NULL DEFAULT 'active',
    description text,
    z_code text,
    first_identified_at timestamptz DEFAULT now(),
    resolved_at timestamptz,
    created_at timestamptz DEFAULT now(),
    updated_at timestamptz DEFAULT now(),
    UNIQUE (patient_id, factor_type)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.sdoh_factors TO authenticated;
GRANT ALL ON public.sdoh_factors TO service_role;

ALTER TABLE public.sdoh_factors ENABLE ROW LEVEL SECURITY;

CREATE POLICY "SDOH factors viewable by authenticated users"
    ON public.sdoh_factors FOR SELECT
    TO authenticated USING (true);

CREATE POLICY "SDOH factors editable by authenticated users"
    ON public.sdoh_factors FOR ALL
    TO authenticated USING (true);

CREATE TABLE public.sdoh_referrals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    resource_id uuid REFERENCES public.community_resources(id) ON DELETE SET NULL,
    factor_type text NOT NULL,
    status text NOT NULL DEFAULT 'pending',
    referred_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    notes text,
    contact_date timestamptz,
    outcome text,
    created_at timestamptz DEFAULT now(),
    updated_at timestamptz DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.sdoh_referrals TO authenticated;
GRANT ALL ON public.sdoh_referrals TO service_role;

ALTER TABLE public.sdoh_referrals ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Referrals viewable by authenticated users"
    ON public.sdoh_referrals FOR SELECT
    TO authenticated USING (true);

CREATE POLICY "Referrals editable by authenticated users"
    ON public.sdoh_referrals FOR ALL
    TO authenticated USING (true);

CREATE INDEX idx_sdoh_screenings_patient ON public.sdoh_screenings (patient_id);
CREATE INDEX idx_sdoh_screenings_completed ON public.sdoh_screenings (completed_at DESC);
CREATE INDEX idx_sdoh_factors_patient ON public.sdoh_factors (patient_id);
CREATE INDEX idx_sdoh_factors_status ON public.sdoh_factors (status);
CREATE INDEX idx_sdoh_referrals_patient ON public.sdoh_referrals (patient_id);
CREATE INDEX idx_sdoh_referrals_status ON public.sdoh_referrals (status);
CREATE INDEX idx_community_resources_category ON public.community_resources (category);
CREATE INDEX idx_community_resources_zip ON public.community_resources (zip_code);