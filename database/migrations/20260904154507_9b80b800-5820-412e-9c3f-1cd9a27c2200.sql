-- Annual exams, e-consults, multilingual patient instructions, and group visits.
-- Conventions follow the existing clinical tables: patient_id -> patients ON DELETE
-- CASCADE, physician_id -> auth.users ON DELETE SET NULL, physician-scoped RLS,
-- portal reads through private.current_portal_patient_id().

-- ---------------------------------------------------------------------------
-- health_exams
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.health_exams (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    physician_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    exam_type text NOT NULL DEFAULT 'annual',
    exam_date date,
    status text NOT NULL DEFAULT 'planned',
    -- Preventive checklist items as [{ id, label, done }]; the checklist lives
    -- with the exam so a completed exam keeps the record of what was done.
    preventive_items jsonb NOT NULL DEFAULT '[]'::jsonb,
    screenings_reviewed boolean NOT NULL DEFAULT false,
    immunizations_reviewed boolean NOT NULL DEFAULT false,
    care_gaps_reviewed boolean NOT NULL DEFAULT false,
    notes text,
    completed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.health_exams TO authenticated;
GRANT ALL ON public.health_exams TO service_role;
ALTER TABLE public.health_exams ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own exams"
    ON public.health_exams FOR SELECT TO authenticated USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own exams"
    ON public.health_exams FOR INSERT TO authenticated WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own exams"
    ON public.health_exams FOR UPDATE TO authenticated USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own exams"
    ON public.health_exams FOR DELETE TO authenticated USING (auth.uid() = physician_id);

CREATE INDEX IF NOT EXISTS idx_health_exams_patient ON public.health_exams (patient_id, exam_date DESC);
CREATE INDEX IF NOT EXISTS idx_health_exams_physician ON public.health_exams (physician_id, status);

DROP TRIGGER IF EXISTS update_health_exams_updated_at ON public.health_exams;
CREATE TRIGGER update_health_exams_updated_at
    BEFORE UPDATE ON public.health_exams
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- econsults + econsult_messages
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.econsults (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    physician_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    clinical_question text NOT NULL,
    specialty text NOT NULL,
    urgency text NOT NULL DEFAULT 'routine',
    status text NOT NULL DEFAULT 'open',
    specialist_name text,
    clinical_summary text,
    billed_code text,
    billed_at timestamptz,
    closed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.econsults TO authenticated;
GRANT ALL ON public.econsults TO service_role;
ALTER TABLE public.econsults ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own e-consults"
    ON public.econsults FOR SELECT TO authenticated USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own e-consults"
    ON public.econsults FOR INSERT TO authenticated WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own e-consults"
    ON public.econsults FOR UPDATE TO authenticated USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own e-consults"
    ON public.econsults FOR DELETE TO authenticated USING (auth.uid() = physician_id);

CREATE INDEX IF NOT EXISTS idx_econsults_patient ON public.econsults (patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_econsults_physician_status ON public.econsults (physician_id, status);

DROP TRIGGER IF EXISTS update_econsults_updated_at ON public.econsults;
CREATE TRIGGER update_econsults_updated_at
    BEFORE UPDATE ON public.econsults
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE IF NOT EXISTS public.econsult_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    econsult_id uuid REFERENCES public.econsults(id) ON DELETE CASCADE NOT NULL,
    author_role text NOT NULL,
    author_name text,
    body text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.econsult_messages TO authenticated;
GRANT ALL ON public.econsult_messages TO service_role;
ALTER TABLE public.econsult_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view messages on their e-consults"
    ON public.econsult_messages FOR SELECT TO authenticated USING (
      EXISTS (SELECT 1 FROM public.econsults e
               WHERE e.id = econsult_messages.econsult_id AND e.physician_id = auth.uid())
    );
CREATE POLICY "Physicians can post on their e-consults"
    ON public.econsult_messages FOR INSERT TO authenticated WITH CHECK (
      EXISTS (SELECT 1 FROM public.econsults e
               WHERE e.id = econsult_messages.econsult_id AND e.physician_id = auth.uid())
    );
CREATE POLICY "Physicians can edit messages on their e-consults"
    ON public.econsult_messages FOR UPDATE TO authenticated USING (
      EXISTS (SELECT 1 FROM public.econsults e
               WHERE e.id = econsult_messages.econsult_id AND e.physician_id = auth.uid())
    );
CREATE POLICY "Physicians can delete messages on their e-consults"
    ON public.econsult_messages FOR DELETE TO authenticated USING (
      EXISTS (SELECT 1 FROM public.econsults e
               WHERE e.id = econsult_messages.econsult_id AND e.physician_id = auth.uid())
    );

CREATE INDEX IF NOT EXISTS idx_econsult_messages_econsult ON public.econsult_messages (econsult_id, created_at);

DROP TRIGGER IF EXISTS update_econsult_messages_updated_at ON public.econsult_messages;
CREATE TRIGGER update_econsult_messages_updated_at
    BEFORE UPDATE ON public.econsult_messages
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- patient_instructions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.patient_instructions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    physician_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    note_id uuid REFERENCES public.patient_notes(id) ON DELETE SET NULL,
    title text NOT NULL,
    source_text text NOT NULL,
    language text NOT NULL,
    translated_text text,
    status text NOT NULL DEFAULT 'pending_translation',
    error text,
    released_to_patient boolean NOT NULL DEFAULT false,
    released_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.patient_instructions TO authenticated;
GRANT ALL ON public.patient_instructions TO service_role;
ALTER TABLE public.patient_instructions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own patient instructions"
    ON public.patient_instructions FOR SELECT TO authenticated USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own patient instructions"
    ON public.patient_instructions FOR INSERT TO authenticated WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own patient instructions"
    ON public.patient_instructions FOR UPDATE TO authenticated USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own patient instructions"
    ON public.patient_instructions FOR DELETE TO authenticated USING (auth.uid() = physician_id);

CREATE POLICY "Patients can view released instructions"
    ON public.patient_instructions FOR SELECT TO authenticated USING (
      released_to_patient = true
      AND patient_id = private.current_portal_patient_id()
    );

CREATE INDEX IF NOT EXISTS idx_patient_instructions_patient ON public.patient_instructions (patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_patient_instructions_physician ON public.patient_instructions (physician_id, status);

DROP TRIGGER IF EXISTS update_patient_instructions_updated_at ON public.patient_instructions;
CREATE TRIGGER update_patient_instructions_updated_at
    BEFORE UPDATE ON public.patient_instructions
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- group_visits + group_visit_attendees
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.group_visits (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    physician_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title text NOT NULL,
    topic text,
    session_date timestamptz NOT NULL,
    duration_minutes integer NOT NULL DEFAULT 60,
    location text,
    status text NOT NULL DEFAULT 'scheduled',
    shared_note text,
    billed_code text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.group_visits TO authenticated;
GRANT ALL ON public.group_visits TO service_role;
ALTER TABLE public.group_visits ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own group visits"
    ON public.group_visits FOR SELECT TO authenticated USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own group visits"
    ON public.group_visits FOR INSERT TO authenticated WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own group visits"
    ON public.group_visits FOR UPDATE TO authenticated USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own group visits"
    ON public.group_visits FOR DELETE TO authenticated USING (auth.uid() = physician_id);

CREATE INDEX IF NOT EXISTS idx_group_visits_physician ON public.group_visits (physician_id, session_date DESC);

DROP TRIGGER IF EXISTS update_group_visits_updated_at ON public.group_visits;
CREATE TRIGGER update_group_visits_updated_at
    BEFORE UPDATE ON public.group_visits
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE IF NOT EXISTS public.group_visit_attendees (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_visit_id uuid REFERENCES public.group_visits(id) ON DELETE CASCADE NOT NULL,
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    attended boolean NOT NULL DEFAULT false,
    billed boolean NOT NULL DEFAULT false,
    billed_code text,
    notes text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.group_visit_attendees TO authenticated;
GRANT ALL ON public.group_visit_attendees TO service_role;
ALTER TABLE public.group_visit_attendees ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view attendees of their group visits"
    ON public.group_visit_attendees FOR SELECT TO authenticated USING (
      EXISTS (SELECT 1 FROM public.group_visits g
               WHERE g.id = group_visit_attendees.group_visit_id AND g.physician_id = auth.uid())
    );
CREATE POLICY "Physicians can add attendees to their group visits"
    ON public.group_visit_attendees FOR INSERT TO authenticated WITH CHECK (
      EXISTS (SELECT 1 FROM public.group_visits g
               WHERE g.id = group_visit_attendees.group_visit_id AND g.physician_id = auth.uid())
    );
CREATE POLICY "Physicians can update attendees of their group visits"
    ON public.group_visit_attendees FOR UPDATE TO authenticated USING (
      EXISTS (SELECT 1 FROM public.group_visits g
               WHERE g.id = group_visit_attendees.group_visit_id AND g.physician_id = auth.uid())
    );
CREATE POLICY "Physicians can remove attendees from their group visits"
    ON public.group_visit_attendees FOR DELETE TO authenticated USING (
      EXISTS (SELECT 1 FROM public.group_visits g
               WHERE g.id = group_visit_attendees.group_visit_id AND g.physician_id = auth.uid())
    );

CREATE INDEX IF NOT EXISTS idx_group_visit_attendees_visit ON public.group_visit_attendees (group_visit_id);
CREATE INDEX IF NOT EXISTS idx_group_visit_attendees_patient ON public.group_visit_attendees (patient_id);

DROP TRIGGER IF EXISTS update_group_visit_attendees_updated_at ON public.group_visit_attendees;
CREATE TRIGGER update_group_visit_attendees_updated_at
    BEFORE UPDATE ON public.group_visit_attendees
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();