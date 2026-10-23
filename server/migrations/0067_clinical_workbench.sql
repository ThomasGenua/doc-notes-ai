-- Selected-source preparation only. No EMR, prescribing or autonomous transport.
CREATE TABLE public.workbench_library (
 id uuid PRIMARY KEY, physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 practice_id uuid REFERENCES public.practices(id) ON DELETE CASCADE,
 family_id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 kind text NOT NULL CHECK(kind IN ('playbook','evidence','recipe')), name text NOT NULL,
 content jsonb NOT NULL, hash text NOT NULL, approved boolean NOT NULL, withdrawn boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(physician_id,family_id,version)
);
CREATE FUNCTION public.workbench_provider(practice uuid, member uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.practice_members m JOIN public.users u ON u.id=m.user_id
 WHERE m.practice_id=practice AND m.user_id=member AND m.is_active AND m.role IN ('owner','admin','provider') AND u.email_confirmed_at IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION public.workbench_provider(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.workbench_provider(uuid,uuid) TO authenticated,service_role;
ALTER TABLE public.workbench_library ENABLE ROW LEVEL SECURITY;
CREATE POLICY workbench_library_access ON public.workbench_library TO authenticated
 USING(physician_id=auth.uid() OR (approved AND NOT withdrawn AND public.workbench_provider(practice_id,auth.uid()) AND public.workbench_provider(practice_id,physician_id)))
 WITH CHECK(physician_id=auth.uid());
CREATE FUNCTION public.guard_workbench_library() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' AND current_setting('app.allow_destructive_purge',true)='on' THEN RETURN OLD; END IF;
 IF TG_OP='DELETE' OR current_setting('app.connected_workflow_write',true) IS DISTINCT FROM 'on' OR NEW.physician_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'use the library workflow' USING ERRCODE='42501'; END IF;
 IF TG_OP='UPDATE' AND (OLD.withdrawn OR NOT NEW.withdrawn OR (to_jsonb(NEW)-'withdrawn') IS DISTINCT FROM (to_jsonb(OLD)-'withdrawn')) THEN RAISE EXCEPTION 'library versions are immutable' USING ERRCODE='42501'; END IF;
 IF TG_OP='INSERT' AND NEW.practice_id IS NOT NULL AND NOT public.workbench_provider(NEW.practice_id,NEW.physician_id) THEN RAISE EXCEPTION 'active provider membership required' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_workbench_library BEFORE INSERT OR UPDATE OR DELETE ON public.workbench_library FOR EACH ROW EXECUTE FUNCTION public.guard_workbench_library();

CREATE TABLE public.clinical_workbenches (
 id uuid PRIMARY KEY, physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 title text NOT NULL, payload jsonb NOT NULL, prepared jsonb NOT NULL DEFAULT '{}', approvals jsonb NOT NULL DEFAULT '{}',
 source_stamps jsonb NOT NULL, version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.workbench_versions (
 id uuid PRIMARY KEY, workbench_id uuid NOT NULL REFERENCES public.clinical_workbenches(id) ON DELETE CASCADE,
 physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE, patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 version integer NOT NULL, operation text NOT NULL, snapshot jsonb NOT NULL, request_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(workbench_id,version)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['clinical_workbenches','workbench_versions'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY own_workbench ON public.%I TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid())',t);
  EXECUTE format('CREATE TRIGGER guard_connected_workflow BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_connected_workflow()',t);
 END LOOP;
END $$;
CREATE FUNCTION public.guard_workbench_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='workbench_versions' OR NEW.id<>OLD.id OR NEW.physician_id<>OLD.physician_id OR NEW.patient_id<>OLD.patient_id OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'immutable history and identity; next version required' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_workbench_version BEFORE UPDATE ON public.clinical_workbenches FOR EACH ROW EXECUTE FUNCTION public.guard_workbench_version();
CREATE TRIGGER guard_workbench_version BEFORE UPDATE ON public.workbench_versions FOR EACH ROW EXECUTE FUNCTION public.guard_workbench_version();
CREATE FUNCTION public.workbench_source_owned(kind text, source uuid, patient uuid, owner_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE kind
 WHEN 'note' THEN EXISTS(SELECT 1 FROM public.patient_notes WHERE id=source AND patient_id=patient AND physician_id=owner_id)
 WHEN 'document' THEN EXISTS(SELECT 1 FROM public.patient_documents WHERE id=source AND patient_id=patient AND physician_id=owner_id AND withdrawn_at IS NULL)
 WHEN 'lab' THEN EXISTS(SELECT 1 FROM public.lab_results WHERE id=source AND patient_id=patient AND physician_id=owner_id)
 WHEN 'prescription' THEN EXISTS(SELECT 1 FROM public.prescriptions WHERE id=source AND patient_id=patient AND physician_id=owner_id)
 WHEN 'referral' THEN EXISTS(SELECT 1 FROM public.referrals WHERE id=source AND patient_id=patient AND physician_id=owner_id)
 ELSE false END
$$;
REVOKE ALL ON FUNCTION public.workbench_source_owned(text,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.workbench_available(workbench uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.clinical_workbenches w JOIN public.patients p ON p.id=w.patient_id AND p.physician_id=w.physician_id AND p.archived_at IS NULL
 WHERE w.id=workbench AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(w.payload->'sources') s WHERE public.care_source_stamp(s->>'kind',(s->>'id')::uuid) IS NULL OR NOT public.workbench_source_owned(s->>'kind',(s->>'id')::uuid,w.patient_id,w.physician_id))
 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(w.payload->'library') s LEFT JOIN public.workbench_library l ON l.id=(s->>'id')::uuid
 WHERE l.id IS NULL OR l.withdrawn OR NOT l.approved OR l.content->>'reviewBy'<public.clinic_today()::text OR l.hash<>s->>'hash'
 OR (l.physician_id<>w.physician_id AND NOT (public.workbench_provider(l.practice_id,w.physician_id) AND public.workbench_provider(l.practice_id,l.physician_id)))))
$$;
REVOKE ALL ON FUNCTION public.workbench_available(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.workbench_available(uuid) TO authenticated,service_role;

CREATE TABLE public.workbench_consults (
 id uuid PRIMARY KEY, workbench_id uuid NOT NULL REFERENCES public.clinical_workbenches(id) ON DELETE CASCADE,
 physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE, patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 recipient_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE, practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
 workbench_version integer NOT NULL, packet jsonb NOT NULL, expires_at timestamptz NOT NULL, revoked boolean NOT NULL DEFAULT false,
 request_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.workbench_consult_access(consult uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.workbench_consults c JOIN public.clinical_workbenches w ON w.id=c.workbench_id
 WHERE c.id=consult AND public.workbench_available(w.id) AND (c.physician_id=auth.uid() OR
 (c.recipient_id=auth.uid() AND NOT c.revoked AND c.expires_at>now() AND w.version=c.workbench_version
 AND public.workbench_provider(c.practice_id,c.recipient_id) AND public.workbench_provider(c.practice_id,c.physician_id)
 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(w.source_stamps) s WHERE s->>'stamp' IS DISTINCT FROM public.care_source_stamp(s->>'kind',(s->>'id')::uuid)))))
$$;
REVOKE ALL ON FUNCTION public.workbench_consult_access(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.workbench_consult_access(uuid) TO authenticated,service_role;
ALTER TABLE public.workbench_consults ENABLE ROW LEVEL SECURITY;
CREATE POLICY workbench_consult_access ON public.workbench_consults TO authenticated USING(physician_id=auth.uid() OR public.workbench_consult_access(id)) WITH CHECK(physician_id=auth.uid());
CREATE TABLE public.workbench_comments (
 id uuid PRIMARY KEY, consult_id uuid NOT NULL REFERENCES public.workbench_consults(id) ON DELETE CASCADE,
 physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE, patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE, body text NOT NULL CHECK(length(body) BETWEEN 1 AND 3000), created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.workbench_comments ENABLE ROW LEVEL SECURITY;
CREATE POLICY workbench_comment_access ON public.workbench_comments TO authenticated USING(public.workbench_consult_access(consult_id)) WITH CHECK(actor_id=auth.uid() AND public.workbench_consult_access(consult_id));
CREATE FUNCTION public.guard_workbench_consult() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' AND current_setting('app.allow_destructive_purge',true)='on' THEN RETURN OLD; END IF;
 IF TG_OP='DELETE' OR current_setting('app.connected_workflow_write',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'use the consultation workflow' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_NAME='workbench_comments' THEN
  IF TG_OP<>'INSERT' OR NEW.actor_id<>auth.uid() OR NOT EXISTS(SELECT 1 FROM public.workbench_consults c WHERE c.id=NEW.consult_id AND c.patient_id=NEW.patient_id AND c.physician_id=NEW.physician_id AND NOT c.revoked AND c.expires_at>now() AND public.workbench_consult_access(c.id)) THEN RAISE EXCEPTION 'active selected packet required; comments are immutable' USING ERRCODE='42501'; END IF;
 ELSE
  IF NEW.physician_id<>auth.uid() OR NOT EXISTS(SELECT 1 FROM public.clinical_workbenches w WHERE w.id=NEW.workbench_id AND w.physician_id=NEW.physician_id AND w.patient_id=NEW.patient_id) THEN RAISE EXCEPTION 'owned workspace required' USING ERRCODE='42501'; END IF;
  IF TG_OP='UPDATE' AND (OLD.revoked OR NOT NEW.revoked OR (to_jsonb(NEW)-'revoked') IS DISTINCT FROM (to_jsonb(OLD)-'revoked')) THEN RAISE EXCEPTION 'immutable selected packet' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_workbench_consult BEFORE INSERT OR UPDATE OR DELETE ON public.workbench_consults FOR EACH ROW EXECUTE FUNCTION public.guard_workbench_consult();
CREATE TRIGGER guard_workbench_consult BEFORE INSERT OR UPDATE OR DELETE ON public.workbench_comments FOR EACH ROW EXECUTE FUNCTION public.guard_workbench_consult();
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['workbench_library','clinical_workbenches','workbench_versions','workbench_consults','workbench_comments'] LOOP
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated,service_role',t);
 END LOOP;
END $$;
CREATE INDEX workbench_chart ON public.clinical_workbenches(physician_id,patient_id,id);
CREATE INDEX workbench_library_search ON public.workbench_library(physician_id,kind,id);
CREATE INDEX workbench_consult_recipient ON public.workbench_consults(recipient_id,expires_at,id);
