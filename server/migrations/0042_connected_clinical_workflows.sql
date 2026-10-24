-- Separate patient reports, proposed medication changes and recorded follow-up
-- from signed notes and prescriptions. These tables have no generic API route.
ALTER TABLE public.patient_notes ADD COLUMN intake_context jsonb;
CREATE TABLE public.clinic_pdf_templates (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  original bytea NOT NULL CHECK (octet_length(original) <= 3145728),
  source_hash text NOT NULL,
  fields jsonb NOT NULL CHECK (jsonb_typeof(fields)='array' AND jsonb_array_length(fields) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.clinic_pdf_copies (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  template_id uuid NOT NULL REFERENCES public.clinic_pdf_templates(id),
  answers jsonb NOT NULL CHECK (octet_length(answers::text)<=100000),
  content_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.visit_intakes (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  appointment_id uuid NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
  submitted_by uuid NOT NULL,
  language text NOT NULL CHECK (language IN ('en','fr','es','pt','zh','ja','it')),
  answers jsonb NOT NULL CHECK (octet_length(answers::text)<=20000),
  content_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (appointment_id,patient_id)
);

CREATE TABLE public.medication_comparison_reviews (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  document_id uuid REFERENCES public.patient_documents(id) ON DELETE SET NULL,
  source_hash text NOT NULL,
  changes jsonb NOT NULL CHECK (octet_length(changes::text)<=100000),
  previous_list jsonb NOT NULL,
  resulting_list jsonb NOT NULL,
  content_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.result_followthrough (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  source_kind text NOT NULL CHECK (source_kind IN ('lab','document')),
  source_id uuid NOT NULL,
  source_hash text NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  state text NOT NULL DEFAULT 'received' CHECK (state IN ('received','reviewed','communicated','follow_up','completed')),
  plan text NOT NULL DEFAULT '' CHECK (length(plan)<=3000),
  communication text NOT NULL DEFAULT '' CHECK (length(communication)<=2000),
  due_date date,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  mutation_id uuid NOT NULL,
  mutation_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (physician_id,patient_id,source_kind,source_id)
);
CREATE INDEX result_followthrough_queue ON public.result_followthrough(physician_id,state,due_date,id);

CREATE TABLE public.result_followthrough_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  followthrough_id uuid NOT NULL REFERENCES public.result_followthrough(id) ON DELETE CASCADE,
  state text NOT NULL, version integer NOT NULL,
  details jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['clinic_pdf_templates','clinic_pdf_copies','medication_comparison_reviews','result_followthrough','result_followthrough_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY own_workflow ON public.%I TO authenticated USING (physician_id=auth.uid()) WITH CHECK (physician_id=auth.uid())',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('GRANT SELECT,INSERT,DELETE ON public.%I TO authenticated,service_role',t);
  END LOOP;
END $$;

CREATE FUNCTION public.guard_note_intake_context() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND (NEW.intake_context IS DISTINCT FROM OLD.intake_context OR
    (OLD.intake_context IS NOT NULL AND (NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.appointment_id IS DISTINCT FROM OLD.appointment_id))) THEN
    RAISE EXCEPTION 'the original patient intake context is immutable' USING ERRCODE='42501';
  END IF;
  IF TG_OP='INSERT' AND NEW.intake_context IS NOT NULL AND (
    coalesce(current_setting('app.connected_workflow_write',true),'')<>'on' OR NOT EXISTS (
      SELECT 1 FROM public.visit_intakes i WHERE i.id=(NEW.intake_context->>'intakeId')::uuid
        AND i.patient_id=NEW.patient_id AND i.physician_id=NEW.physician_id AND i.appointment_id=NEW.appointment_id)) THEN
    RAISE EXCEPTION 'intake must match the attached encounter' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_note_intake_context BEFORE INSERT OR UPDATE ON public.patient_notes FOR EACH ROW EXECUTE FUNCTION public.guard_note_intake_context();
GRANT UPDATE ON public.result_followthrough TO authenticated,service_role;
ALTER TABLE public.visit_intakes ENABLE ROW LEVEL SECURITY;
CREATE POLICY intake_read ON public.visit_intakes FOR SELECT TO authenticated
  USING (physician_id=auth.uid() OR patient_id=private.current_portal_patient_id());
CREATE POLICY intake_create ON public.visit_intakes FOR INSERT TO authenticated
  WITH CHECK (patient_id=private.current_portal_patient_id() AND submitted_by=auth.uid());
CREATE POLICY intake_purge ON public.visit_intakes FOR DELETE TO authenticated USING (physician_id=auth.uid());
REVOKE ALL ON public.visit_intakes FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,DELETE ON public.visit_intakes TO authenticated,service_role;

CREATE FUNCTION public.guard_connected_workflow() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF coalesce(current_setting('app.allow_destructive_purge',true),'')='on' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'workflow records are retained' USING ERRCODE='42501';
  END IF;
  IF coalesce(current_setting('app.connected_workflow_write',true),'')<>'on' THEN
    RAISE EXCEPTION 'use the connected clinical workflow' USING ERRCODE='42501';
  END IF;
  IF TG_TABLE_NAME='visit_intakes' THEN
    IF NOT EXISTS(SELECT 1 FROM public.appointments a WHERE a.id=NEW.appointment_id
      AND a.patient_id=NEW.patient_id AND a.physician_id=NEW.physician_id) THEN
      RAISE EXCEPTION 'intake must belong to this appointment' USING ERRCODE='42501';
    END IF;
  ELSIF NEW.physician_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'workflow owner does not match' USING ERRCODE='42501';
  END IF;
  IF TG_TABLE_NAME<>'clinic_pdf_templates' THEN
    IF NOT EXISTS(SELECT 1 FROM public.patients p
      WHERE p.id=NEW.patient_id AND p.physician_id=NEW.physician_id AND p.archived_at IS NULL) THEN
      RAISE EXCEPTION 'active owned chart required' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['clinic_pdf_templates','clinic_pdf_copies','visit_intakes','medication_comparison_reviews','result_followthrough','result_followthrough_events'] LOOP
    EXECUTE format('CREATE TRIGGER guard_connected_workflow BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_connected_workflow()',t);
  END LOOP;
END $$;
