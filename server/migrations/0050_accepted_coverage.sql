ALTER TABLE public.clinic_work_coverage ADD COLUMN response text NOT NULL DEFAULT 'unrequested'
  CHECK(response IN ('unrequested','requested','accepted','declined','cancelled'));
CREATE TABLE public.clinic_coverage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  backup_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  starts_on date NOT NULL, ends_on date NOT NULL, response text NOT NULL,
  enabled boolean NOT NULL, version integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(physician_id,version)
);
ALTER TABLE public.clinic_coverage_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY coverage_event_read ON public.clinic_coverage_events FOR SELECT TO authenticated
  USING(physician_id=auth.uid() OR (backup_id=auth.uid() AND private.is_practice_member(auth.uid(),practice_id) AND private.is_practice_member(physician_id,practice_id)));
REVOKE ALL ON public.clinic_coverage_events FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.clinic_coverage_events TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.guard_clinic_coverage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' AND coalesce(current_setting('app.allow_destructive_purge',true),'')='on' THEN RETURN OLD; END IF;
  IF coalesce(current_setting('app.connected_workflow_write',true),'')<>'on' THEN RAISE EXCEPTION 'use the clinic coverage workflow' USING ERRCODE='42501'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF TG_OP='UPDATE' AND (NEW.physician_id<>OLD.physician_id OR NEW.version<>OLD.version+1) THEN
    RAISE EXCEPTION 'current coverage version required' USING ERRCODE='42501'; END IF;
  IF TG_OP='UPDATE' AND auth.uid()=OLD.backup_id AND coalesce(current_setting('app.coverage_response',true),'')='on' THEN
    IF OLD.response<>'requested' OR NOT OLD.enabled OR OLD.ends_on<public.clinic_today()
      OR NOT private.is_practice_member(OLD.physician_id,OLD.practice_id) OR NOT private.is_practice_member(auth.uid(),OLD.practice_id)
      OR NEW.response NOT IN ('accepted','declined')
      OR (to_jsonb(NEW)-ARRAY['response','version','mutation_id','mutation_hash']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['response','version','mutation_id','mutation_hash']) THEN
      RAISE EXCEPTION 'coverage request no longer available' USING ERRCODE='42501'; END IF;
  ELSIF NEW.physician_id=auth.uid() THEN
    IF (NEW.enabled AND (NOT public.task_handoff_eligible(NEW.practice_id,NEW.backup_id) OR NEW.response<>'requested'))
      OR (NOT NEW.enabled AND NEW.response<>'cancelled') THEN RAISE EXCEPTION 'request eligible coverage explicitly' USING ERRCODE='42501'; END IF;
  ELSE RAISE EXCEPTION 'coverage access denied' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.record_coverage_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  INSERT INTO public.clinic_coverage_events(physician_id,backup_id,practice_id,actor_id,starts_on,ends_on,response,enabled,version)
    VALUES(NEW.physician_id,NEW.backup_id,NEW.practice_id,auth.uid(),NEW.starts_on,NEW.ends_on,NEW.response,NEW.enabled,NEW.version);
  RETURN NEW;
END $$;
CREATE TRIGGER record_coverage_event AFTER INSERT OR UPDATE ON public.clinic_work_coverage
  FOR EACH ROW EXECUTE FUNCTION public.record_coverage_event();

CREATE FUNCTION public.respond_clinic_coverage(owner_id uuid, expected_version integer, decision text, retry_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE item public.clinic_work_coverage; request_hash text;
BEGIN
  IF auth.uid() IS NULL OR decision NOT IN ('accepted','declined') OR retry_id IS NULL OR expected_version<1 THEN RAISE EXCEPTION 'invalid response'; END IF;
  SELECT * INTO item FROM public.clinic_work_coverage WHERE physician_id=owner_id AND backup_id=auth.uid() FOR UPDATE;
  IF NOT FOUND OR NOT private.is_practice_member(auth.uid(),item.practice_id) OR NOT private.is_practice_member(owner_id,item.practice_id) THEN
    RAISE EXCEPTION 'coverage access denied' USING ERRCODE='42501'; END IF;
  request_hash:=encode(sha256(convert_to(jsonb_build_array(owner_id,expected_version,decision,auth.uid())::text,'UTF8')),'hex');
  IF item.mutation_id=retry_id AND item.mutation_hash=request_hash THEN RETURN jsonb_build_object('version',item.version,'response',item.response); END IF;
  IF item.version<>expected_version THEN RAISE EXCEPTION 'coverage changed'; END IF;
  PERFORM set_config('app.connected_workflow_write','on',true);
  PERFORM set_config('app.coverage_response','on',true);
  UPDATE public.clinic_work_coverage SET response=decision,version=version+1,mutation_id=retry_id,mutation_hash=request_hash
    WHERE physician_id=owner_id RETURNING * INTO item;
  RETURN jsonb_build_object('version',item.version,'response',item.response);
END $$;
REVOKE ALL ON FUNCTION public.record_coverage_event(),public.respond_clinic_coverage(uuid,integer,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.respond_clinic_coverage(uuid,integer,text,uuid) TO authenticated,service_role;
