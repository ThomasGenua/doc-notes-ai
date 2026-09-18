-- Remote Patient Monitoring (RPM) tables

CREATE TABLE public.rpm_enrollments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    physician_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    device_type text NOT NULL, -- bp_cuff, glucose_meter, pulse_oximeter, scale, thermometer
    device_name text,
    status text NOT NULL DEFAULT 'pending_setup', -- pending_setup, active, paused, discontinued
    enrollment_date timestamptz DEFAULT now(),
    target_readings_per_day integer DEFAULT 1,
    expected_duration_days integer DEFAULT 90,
    billing_code text, -- 99453-99458
    notes text,
    created_at timestamptz DEFAULT now(),
    updated_at timestamptz DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rpm_enrollments TO authenticated;
GRANT ALL ON public.rpm_enrollments TO service_role;

ALTER TABLE public.rpm_enrollments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own RPM enrollments"
    ON public.rpm_enrollments FOR SELECT
    TO authenticated USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own RPM enrollments"
    ON public.rpm_enrollments FOR INSERT
    TO authenticated WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own RPM enrollments"
    ON public.rpm_enrollments FOR UPDATE
    TO authenticated USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own RPM enrollments"
    ON public.rpm_enrollments FOR DELETE
    TO authenticated USING (auth.uid() = physician_id);

CREATE TABLE public.rpm_readings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    enrollment_id uuid REFERENCES public.rpm_enrollments(id) ON DELETE CASCADE NOT NULL,
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    recorded_at timestamptz DEFAULT now(),
    systolic integer,
    diastolic integer,
    heart_rate integer,
    blood_glucose numeric,
    oxygen_saturation numeric,
    weight numeric,
    temperature numeric,
    is_manual_entry boolean DEFAULT false,
    notes text,
    created_at timestamptz DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rpm_readings TO authenticated;
GRANT ALL ON public.rpm_readings TO service_role;

ALTER TABLE public.rpm_readings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own RPM readings"
    ON public.rpm_readings FOR SELECT
    TO authenticated USING (
        EXISTS (SELECT 1 FROM public.rpm_enrollments e WHERE e.id = enrollment_id AND e.physician_id = auth.uid())
    );

CREATE POLICY "Physicians can insert their own RPM readings"
    ON public.rpm_readings FOR INSERT
    TO authenticated WITH CHECK (
        EXISTS (SELECT 1 FROM public.rpm_enrollments e WHERE e.id = enrollment_id AND e.physician_id = auth.uid())
    );

CREATE POLICY "Physicians can update their own RPM readings"
    ON public.rpm_readings FOR UPDATE
    TO authenticated USING (
        EXISTS (SELECT 1 FROM public.rpm_enrollments e WHERE e.id = enrollment_id AND e.physician_id = auth.uid())
    );

CREATE POLICY "Physicians can delete their own RPM readings"
    ON public.rpm_readings FOR DELETE
    TO authenticated USING (
        EXISTS (SELECT 1 FROM public.rpm_enrollments e WHERE e.id = enrollment_id AND e.physician_id = auth.uid())
    );

CREATE TABLE public.rpm_alerts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    enrollment_id uuid REFERENCES public.rpm_enrollments(id) ON DELETE CASCADE NOT NULL,
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    alert_type text NOT NULL, -- out_of_range, missed_readings, device_issue
    severity text NOT NULL DEFAULT 'medium', -- low, medium, high
    status text NOT NULL DEFAULT 'open', -- open, acknowledged, resolved
    message text NOT NULL,
    triggered_at timestamptz DEFAULT now(),
    acknowledged_at timestamptz,
    resolved_at timestamptz,
    created_at timestamptz DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rpm_alerts TO authenticated;
GRANT ALL ON public.rpm_alerts TO service_role;

ALTER TABLE public.rpm_alerts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own RPM alerts"
    ON public.rpm_alerts FOR SELECT
    TO authenticated USING (
        EXISTS (SELECT 1 FROM public.rpm_enrollments e WHERE e.id = enrollment_id AND e.physician_id = auth.uid())
    );

CREATE POLICY "Physicians can insert their own RPM alerts"
    ON public.rpm_alerts FOR INSERT
    TO authenticated WITH CHECK (
        EXISTS (SELECT 1 FROM public.rpm_enrollments e WHERE e.id = enrollment_id AND e.physician_id = auth.uid())
    );

CREATE POLICY "Physicians can update their own RPM alerts"
    ON public.rpm_alerts FOR UPDATE
    TO authenticated USING (
        EXISTS (SELECT 1 FROM public.rpm_enrollments e WHERE e.id = enrollment_id AND e.physician_id = auth.uid())
    );

CREATE POLICY "Physicians can delete their own RPM alerts"
    ON public.rpm_alerts FOR DELETE
    TO authenticated USING (
        EXISTS (SELECT 1 FROM public.rpm_enrollments e WHERE e.id = enrollment_id AND e.physician_id = auth.uid())
    );

-- Indexes
CREATE INDEX idx_rpm_enrollments_patient ON public.rpm_enrollments (patient_id);
CREATE INDEX idx_rpm_enrollments_status ON public.rpm_enrollments (status);
CREATE INDEX idx_rpm_readings_enrollment ON public.rpm_readings (enrollment_id);
CREATE INDEX idx_rpm_readings_recorded ON public.rpm_readings (recorded_at DESC);
CREATE INDEX idx_rpm_alerts_status ON public.rpm_alerts (status);
CREATE INDEX idx_rpm_alerts_severity ON public.rpm_alerts (severity);