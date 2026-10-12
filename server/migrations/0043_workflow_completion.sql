-- Unapproved form work is durable, versioned and private to its chart owner.
CREATE TABLE public.clinic_pdf_drafts (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  template_id uuid NOT NULL REFERENCES public.clinic_pdf_templates(id),
  answers jsonb NOT NULL CHECK (jsonb_typeof(answers)='object' AND octet_length(answers::text)<=200000),
  reviewed jsonb NOT NULL CHECK (jsonb_typeof(reviewed)='array'),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','discarded')),
  version integer NOT NULL CHECK (version>0),
  mutation_id uuid NOT NULL, mutation_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX clinic_pdf_drafts_patient ON public.clinic_pdf_drafts(physician_id,patient_id,updated_at);
CREATE TABLE public.clinic_pdf_draft_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id uuid NOT NULL REFERENCES public.clinic_pdf_drafts(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  version integer NOT NULL, answers jsonb NOT NULL, reviewed jsonb NOT NULL, state text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(draft_id,version)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['clinic_pdf_drafts','clinic_pdf_draft_versions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY own_workflow ON public.%I TO authenticated USING (physician_id=auth.uid()) WITH CHECK (physician_id=auth.uid())',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('GRANT SELECT,INSERT,DELETE ON public.%I TO authenticated,service_role',t);
    EXECUTE format('CREATE TRIGGER guard_connected_workflow BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_connected_workflow()',t);
  END LOOP;
END $$;
GRANT UPDATE ON public.clinic_pdf_drafts TO authenticated,service_role;
CREATE FUNCTION public.guard_pdf_draft_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' AND NEW.version<>1 OR TG_OP='UPDATE' AND (
    NEW.version<>OLD.version+1 OR NEW.id<>OLD.id OR NEW.physician_id<>OLD.physician_id
    OR NEW.patient_id<>OLD.patient_id OR NEW.template_id<>OLD.template_id OR NEW.created_at<>OLD.created_at) THEN
    RAISE EXCEPTION 'preserve draft identity and advance version' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clinic_pdf_templates t WHERE t.id=NEW.template_id AND t.physician_id=NEW.physician_id) THEN
    RAISE EXCEPTION 'owned template required' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_pdf_draft_version BEFORE INSERT OR UPDATE ON public.clinic_pdf_drafts FOR EACH ROW EXECUTE FUNCTION public.guard_pdf_draft_version();

CREATE TABLE public.visit_intake_amendments (
  id uuid PRIMARY KEY,
  intake_id uuid NOT NULL REFERENCES public.visit_intakes(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  submitted_by uuid NOT NULL,
  revision integer NOT NULL CHECK(revision>0),
  language text NOT NULL CHECK(language IN ('en','fr','es','pt','zh','ja','it')),
  answers jsonb NOT NULL CHECK(octet_length(answers::text)<=20000),
  supersedes_hash text NOT NULL, content_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(intake_id,supersedes_hash), UNIQUE(intake_id,revision)
);
CREATE TABLE public.visit_intake_reviews (
  id uuid PRIMARY KEY,
  intake_id uuid NOT NULL REFERENCES public.visit_intakes(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  content_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(intake_id,content_hash,physician_id)
);
ALTER TABLE public.visit_intake_amendments ENABLE ROW LEVEL SECURITY;
CREATE POLICY intake_amendment_read ON public.visit_intake_amendments FOR SELECT TO authenticated
  USING(physician_id=auth.uid() OR patient_id=private.current_portal_patient_id());
CREATE POLICY intake_amendment_insert ON public.visit_intake_amendments FOR INSERT TO authenticated
  WITH CHECK(patient_id=private.current_portal_patient_id() AND submitted_by=auth.uid());
CREATE POLICY intake_amendment_purge ON public.visit_intake_amendments FOR DELETE TO authenticated USING(physician_id=auth.uid());
ALTER TABLE public.visit_intake_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY intake_review_owner ON public.visit_intake_reviews TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid());
REVOKE ALL ON public.visit_intake_amendments,public.visit_intake_reviews FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,DELETE ON public.visit_intake_amendments,public.visit_intake_reviews TO authenticated,service_role;
CREATE FUNCTION public.guard_intake_amendment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' AND coalesce(current_setting('app.allow_destructive_purge',true),'')='on' THEN RETURN OLD; END IF;
  IF TG_OP<>'INSERT' OR coalesce(current_setting('app.connected_workflow_write',true),'')<>'on' OR NEW.submitted_by<>auth.uid()
    OR NEW.patient_id IS DISTINCT FROM private.current_portal_patient_id()
    OR NOT EXISTS(SELECT 1 FROM public.visit_intakes i JOIN public.patients p ON p.id=i.patient_id
      WHERE i.id=NEW.intake_id AND i.patient_id=NEW.patient_id AND i.physician_id=NEW.physician_id AND p.archived_at IS NULL) THEN
    RAISE EXCEPTION 'append a correction through the patient intake workflow' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_intake_amendment BEFORE INSERT OR UPDATE OR DELETE ON public.visit_intake_amendments FOR EACH ROW EXECUTE FUNCTION public.guard_intake_amendment();
CREATE TRIGGER guard_intake_review BEFORE INSERT OR UPDATE OR DELETE ON public.visit_intake_reviews FOR EACH ROW EXECUTE FUNCTION public.guard_connected_workflow();
