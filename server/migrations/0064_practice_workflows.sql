-- Explicitly shared work only; no additional chart permissions or transmission.
CREATE TABLE public.care_delegate_grants (
 id uuid PRIMARY KEY, physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 recipient_email text NOT NULL CHECK(recipient_email=lower(btrim(recipient_email))),
 patient_label text NOT NULL, relationship text NOT NULL, authority text NOT NULL,
 scopes text[] NOT NULL CHECK(scopes <@ ARRAY['checkin','recall']::text[] AND cardinality(scopes)>0),
 expires_at timestamptz NOT NULL, accepted_by uuid REFERENCES public.users(id) ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','revoked')),
 request_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(expires_at>created_at)
);
CREATE INDEX care_delegate_recipient ON public.care_delegate_grants(recipient_email,state);
CREATE FUNCTION public.practice_verified_email() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT lower(email) FROM public.users WHERE id=auth.uid() AND email_confirmed_at IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.practice_verified_email() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.practice_verified_email() TO authenticated,service_role;
ALTER TABLE public.care_delegate_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY delegate_access ON public.care_delegate_grants TO authenticated
 USING(physician_id=auth.uid() OR recipient_email=public.practice_verified_email())
 WITH CHECK(physician_id=auth.uid() OR recipient_email=public.practice_verified_email());

CREATE FUNCTION public.practice_work_access(owner_id uuid, patient uuid, recipient uuid, practice uuid, category text, audience text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.patients p WHERE p.id=patient AND p.physician_id=owner_id AND p.archived_at IS NULL)
 AND (owner_id=auth.uid() OR (
   public.practice_verified_email() IS NOT NULL AND (
    (audience='staff' AND recipient=auth.uid() AND EXISTS(SELECT 1 FROM public.practice_members m WHERE m.practice_id=practice AND m.user_id=recipient AND m.is_active)
      AND EXISTS(SELECT 1 FROM public.practice_members m WHERE m.practice_id=practice AND m.user_id=owner_id AND m.is_active AND m.role IN ('owner','admin','provider')))
    OR (audience='patient' AND category IN ('checkin','recall') AND (
      EXISTS(SELECT 1 FROM public.patient_portal_accounts a WHERE a.patient_id=patient AND a.is_active AND lower(a.email)=public.practice_verified_email())
      OR EXISTS(SELECT 1 FROM public.care_delegate_grants g WHERE g.patient_id=patient AND g.physician_id=owner_id AND g.accepted_by=auth.uid()
        AND g.recipient_email=public.practice_verified_email() AND g.state='accepted' AND g.expires_at>now() AND category=ANY(g.scopes))
    ))
   )
 ));
$$;
REVOKE ALL ON FUNCTION public.practice_work_access(uuid,uuid,uuid,uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.practice_work_access(uuid,uuid,uuid,uuid,text,text) TO authenticated,service_role;
-- Serialize reads/writes with external membership and portal-account revocation.
-- Caregiver grant changes also take the API's per-patient advisory lock.
CREATE FUNCTION public.practice_lock_access(owner_id uuid, patient uuid, recipient uuid, practice uuid, category text, audience text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.practice_work_access(owner_id,patient,recipient,practice,category,audience) THEN RETURN false; END IF;
 PERFORM 1 FROM public.patients WHERE id=patient FOR SHARE;
 IF audience='staff' THEN
   PERFORM 1 FROM public.practice_members WHERE practice_id=practice AND user_id IN (owner_id,recipient) ORDER BY user_id FOR SHARE;
 ELSIF audience='patient' THEN
   PERFORM 1 FROM public.patient_portal_accounts WHERE patient_id=patient ORDER BY id FOR SHARE;
   PERFORM 1 FROM public.care_delegate_grants WHERE patient_id=patient ORDER BY id FOR SHARE;
 END IF;
 RETURN public.practice_work_access(owner_id,patient,recipient,practice,category,audience);
END $$;
REVOKE ALL ON FUNCTION public.practice_lock_access(uuid,uuid,uuid,uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.practice_lock_access(uuid,uuid,uuid,uuid,text,text) TO authenticated,service_role;

CREATE TABLE public.practice_work_items (
 id uuid PRIMARY KEY, physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('checkin','recall','form','referral','pharmacy')),
 audience text NOT NULL CHECK(audience IN ('owner','staff','patient')),
 assignee_id uuid REFERENCES public.users(id) ON DELETE CASCADE, practice_id uuid REFERENCES public.practices(id) ON DELETE CASCADE,
 title text NOT NULL, patient_label text NOT NULL, due_on date NOT NULL,
 content jsonb NOT NULL, response jsonb, disposition jsonb,
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','submitted','reviewed','closed','cancelled')),
 version integer NOT NULL DEFAULT 1, request_hash text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((audience='staff' AND kind IN ('form','referral') AND assignee_id IS NOT NULL AND practice_id IS NOT NULL)
   OR (audience='patient' AND kind IN ('checkin','recall') AND assignee_id IS NULL AND practice_id IS NULL)
   OR (audience='owner' AND assignee_id IS NULL AND practice_id IS NULL))
);
CREATE INDEX practice_work_queue ON public.practice_work_items(physician_id,state,due_on,id);
ALTER TABLE public.practice_work_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY shared_work ON public.practice_work_items TO authenticated
 USING(public.practice_work_access(physician_id,patient_id,assignee_id,practice_id,kind,audience))
 WITH CHECK(public.practice_work_access(physician_id,patient_id,assignee_id,practice_id,kind,audience));
CREATE TABLE public.practice_work_events (
 id uuid PRIMARY KEY, work_id uuid NOT NULL REFERENCES public.practice_work_items(id) ON DELETE CASCADE,
 physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 operation text NOT NULL, version integer NOT NULL, payload jsonb NOT NULL, request_hash text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(work_id,version)
);
ALTER TABLE public.practice_work_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY work_history ON public.practice_work_events TO authenticated
 USING(EXISTS(SELECT 1 FROM public.practice_work_items w WHERE w.id=work_id))
 WITH CHECK(actor_id=auth.uid() AND EXISTS(SELECT 1 FROM public.practice_work_items w WHERE w.id=work_id));
CREATE TABLE public.practice_work_configs (
 id uuid PRIMARY KEY, physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('specialty','emr','pdf')),
 name text NOT NULL, content jsonb NOT NULL, version integer NOT NULL DEFAULT 1,
 request_hash text NOT NULL, mutation_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.practice_work_configs ENABLE ROW LEVEL SECURITY;
CREATE POLICY owned_config ON public.practice_work_configs TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid());
CREATE FUNCTION public.guard_practice_work() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' AND current_setting('app.allow_destructive_purge',true)='on' THEN RETURN OLD; END IF;
 IF TG_OP='DELETE' OR current_setting('app.practice_work_write',true) IS DISTINCT FROM 'on' OR auth.uid() IS NULL THEN
   RAISE EXCEPTION 'use the practice workflow' USING ERRCODE='42501'; END IF;
 IF TG_OP='UPDATE' AND TG_TABLE_NAME='practice_work_events' THEN RAISE EXCEPTION 'immutable history' USING ERRCODE='42501'; END IF;
 IF TG_OP='INSERT' AND TG_TABLE_NAME<>'practice_work_events' AND NEW.physician_id<>auth.uid() THEN RAISE EXCEPTION 'owner required' USING ERRCODE='42501'; END IF;
 IF TG_OP='UPDATE' THEN
   IF NEW.physician_id<>OLD.physician_id OR NEW.id<>OLD.id THEN RAISE EXCEPTION 'immutable identity'; END IF;
   IF TG_TABLE_NAME<>'practice_work_configs' THEN
     IF NEW.patient_id<>OLD.patient_id THEN RAISE EXCEPTION 'immutable patient'; END IF;
   END IF;
   IF TG_TABLE_NAME='practice_work_items' THEN
     IF (to_jsonb(NEW)-ARRAY['response','disposition','state','version','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['response','disposition','state','version','updated_at']) THEN RAISE EXCEPTION 'immutable assignment'; END IF;
     IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'version must advance'; END IF;
     IF auth.uid()<>OLD.physician_id AND (NEW.state<>'submitted' OR NEW.disposition IS DISTINCT FROM OLD.disposition OR OLD.state NOT IN ('open','submitted')) THEN RAISE EXCEPTION 'recipient may only submit a response' USING ERRCODE='42501'; END IF;
   ELSIF TG_TABLE_NAME='care_delegate_grants' THEN
     IF (to_jsonb(NEW)-ARRAY['state','accepted_by']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','accepted_by']) OR OLD.state='revoked' THEN RAISE EXCEPTION 'immutable grant'; END IF;
     IF auth.uid()<>OLD.physician_id AND NOT (OLD.state='pending' AND NEW.state='accepted' AND NEW.accepted_by=auth.uid() AND OLD.expires_at>now()) THEN RAISE EXCEPTION 'grant acceptance only' USING ERRCODE='42501'; END IF;
   ELSE
     IF auth.uid()<>OLD.physician_id OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'owner and next version required' USING ERRCODE='42501'; END IF;
   END IF;
 END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['care_delegate_grants','practice_work_items','practice_work_events','practice_work_configs'] LOOP
   EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
   EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated,service_role',t);
   EXECUTE format('CREATE TRIGGER guard_practice_work BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_practice_work()',t);
 END LOOP;
END $$;
