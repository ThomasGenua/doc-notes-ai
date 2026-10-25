-- Ancillary preparation, never an amendment to the signed note.
CREATE TABLE public.encounter_workspaces (
 id uuid PRIMARY KEY REFERENCES public.patient_notes(id) ON DELETE CASCADE,
 patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 payload jsonb NOT NULL, version integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.encounter_work_events (
 id uuid PRIMARY KEY, note_id uuid NOT NULL REFERENCES public.patient_notes(id) ON DELETE CASCADE,
 patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 operation text NOT NULL, request_hash text NOT NULL, response jsonb NOT NULL,
 snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.encounter_draft_reviews (
 id uuid PRIMARY KEY, note_id uuid NOT NULL REFERENCES public.patient_notes(id) ON DELETE CASCADE,
 patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('letter','instructions')),
 source_hash text NOT NULL, draft_hash text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.encounter_work_available(note uuid, patient uuid, owner_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.patient_notes n JOIN public.patients p ON p.id=n.patient_id
 WHERE n.id=note AND n.patient_id=patient AND n.physician_id=owner_id AND p.physician_id=owner_id AND p.archived_at IS NULL)
$$;
REVOKE ALL ON FUNCTION public.encounter_work_available(uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.encounter_work_available(uuid,uuid,uuid) TO authenticated,service_role;
CREATE FUNCTION public.guard_encounter_work() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE note uuid;
BEGIN
 IF TG_OP='DELETE' AND current_setting('app.allow_destructive_purge',true)='on' THEN RETURN OLD; END IF;
 IF TG_OP='DELETE' OR current_setting('app.connected_workflow_write',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'use encounter workflow' USING ERRCODE='42501'; END IF;
 note := CASE WHEN TG_TABLE_NAME='encounter_workspaces' THEN NEW.id ELSE (to_jsonb(NEW)->>'note_id')::uuid END;
 IF NEW.physician_id IS DISTINCT FROM auth.uid() OR NOT public.encounter_work_available(note,NEW.patient_id,NEW.physician_id) THEN RAISE EXCEPTION 'owned encounter required' USING ERRCODE='42501'; END IF;
 IF TG_OP='UPDATE' THEN
  IF TG_TABLE_NAME='encounter_work_events' OR NEW.id<>OLD.id OR NEW.patient_id<>OLD.patient_id OR NEW.physician_id<>OLD.physician_id THEN RAISE EXCEPTION 'immutable identity and history' USING ERRCODE='42501'; END IF;
  IF TG_TABLE_NAME='encounter_workspaces' AND (to_jsonb(NEW)->>'version')::int<>(to_jsonb(OLD)->>'version')::int+1 THEN RAISE EXCEPTION 'next version required' USING ERRCODE='42501'; END IF;
  IF TG_TABLE_NAME='encounter_draft_reviews' AND (to_jsonb(NEW)->>'note_id' IS DISTINCT FROM to_jsonb(OLD)->>'note_id' OR to_jsonb(NEW)->>'kind' IS DISTINCT FROM to_jsonb(OLD)->>'kind') THEN RAISE EXCEPTION 'immutable draft scope' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE t text; scope text; BEGIN
 FOREACH t IN ARRAY ARRAY['encounter_workspaces','encounter_work_events','encounter_draft_reviews'] LOOP
  scope := CASE WHEN t='encounter_workspaces' THEN 'id' ELSE 'note_id' END;
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY own_encounter_work ON public.%I TO authenticated USING(physician_id=auth.uid() AND public.encounter_work_available(%I,patient_id,physician_id)) WITH CHECK(physician_id=auth.uid() AND public.encounter_work_available(%I,patient_id,physician_id))',t,scope,scope);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated,service_role',t);
  EXECUTE format('CREATE TRIGGER guard_encounter_work BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_encounter_work()',t);
 END LOOP;
END $$;
CREATE INDEX encounter_event_history ON public.encounter_work_events(physician_id,note_id,created_at,id);
