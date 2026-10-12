-- Shared BLANK templates are copied into a clinician's private library before use.
-- Published versions never acquire patient answers, and imported copies survive withdrawal.
CREATE TABLE public.clinic_pdf_publications (
  id uuid PRIMARY KEY,
  series_id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 160),
  original bytea NOT NULL CHECK(octet_length(original)<=3145728),
  source_hash text NOT NULL, fields jsonb NOT NULL,
  request_hash text NOT NULL, withdrawn boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(series_id,version)
);
ALTER TABLE public.clinic_pdf_publications ENABLE ROW LEVEL SECURITY;
CREATE POLICY publication_read ON public.clinic_pdf_publications FOR SELECT TO authenticated USING (
  physician_id=auth.uid() OR (private.is_practice_member(auth.uid(),practice_id) AND private.is_practice_member(physician_id,practice_id))
);
CREATE POLICY publication_create ON public.clinic_pdf_publications FOR INSERT TO authenticated WITH CHECK(physician_id=auth.uid());
CREATE POLICY publication_change ON public.clinic_pdf_publications FOR UPDATE TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid());
CREATE POLICY publication_purge ON public.clinic_pdf_publications FOR DELETE TO authenticated USING(physician_id=auth.uid());
REVOKE ALL ON public.clinic_pdf_publications FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.clinic_pdf_publications TO authenticated,service_role;
CREATE FUNCTION public.guard_pdf_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' AND coalesce(current_setting('app.allow_destructive_purge',true),'')='on' THEN RETURN OLD; END IF;
  IF TG_OP='DELETE' OR coalesce(current_setting('app.connected_workflow_write',true),'')<>'on' OR NEW.physician_id<>auth.uid() THEN
    RAISE EXCEPTION 'use the blank form library workflow' USING ERRCODE='42501';
  END IF;
  IF TG_OP='INSERT' AND NOT EXISTS(SELECT 1 FROM public.practice_members m WHERE m.practice_id=NEW.practice_id
    AND m.user_id=auth.uid() AND m.is_active AND m.role IN ('owner','admin','provider')) THEN
    RAISE EXCEPTION 'active practice publisher required' USING ERRCODE='42501';
  END IF;
  IF TG_OP='UPDATE' AND ((to_jsonb(NEW)-'withdrawn') IS DISTINCT FROM (to_jsonb(OLD)-'withdrawn') OR NOT NEW.withdrawn) THEN
    RAISE EXCEPTION 'published form versions are immutable' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_pdf_publication BEFORE INSERT OR UPDATE OR DELETE ON public.clinic_pdf_publications FOR EACH ROW EXECUTE FUNCTION public.guard_pdf_publication();

-- A saved revision must describe its actual parent, not another clinician's draft.
CREATE FUNCTION public.guard_pdf_draft_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.clinic_pdf_drafts d WHERE d.id=NEW.draft_id AND d.physician_id=NEW.physician_id
    AND d.patient_id=NEW.patient_id AND d.version=NEW.version AND d.answers=NEW.answers AND d.reviewed=NEW.reviewed AND d.state=NEW.state) THEN
    RAISE EXCEPTION 'draft history must match the saved parent' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_pdf_draft_history BEFORE INSERT ON public.clinic_pdf_draft_versions FOR EACH ROW EXECUTE FUNCTION public.guard_pdf_draft_history();
