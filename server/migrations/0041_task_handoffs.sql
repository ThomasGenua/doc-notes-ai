-- Explicitly shared task instructions, not shared access to a patient chart.
CREATE TABLE public.task_handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL UNIQUE REFERENCES public.tasks(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  assignee_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 180),
  instructions text NOT NULL CHECK (length(instructions)<=3000),
  due_date date,
  state text NOT NULL CHECK (state IN ('assigned','acknowledged','needs_attention','submitted','accepted','cancelled')),
  source_updated_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  mutation_id uuid NOT NULL, mutation_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX task_handoffs_owner ON public.task_handoffs(physician_id,created_at,id);
CREATE INDEX task_handoffs_assignee ON public.task_handoffs(assignee_id,created_at,id);

CREATE FUNCTION public.task_handoff_visible(handoff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT EXISTS (SELECT 1 FROM public.task_handoffs h WHERE h.id=handoff AND (
    h.physician_id=auth.uid() OR (
      h.assignee_id=auth.uid() AND h.state<>'cancelled'
      AND private.is_practice_member(auth.uid(),h.practice_id)
      AND private.is_practice_member(h.physician_id,h.practice_id)
      AND EXISTS (SELECT 1 FROM public.tasks t LEFT JOIN public.patients p ON p.id=t.patient_id
        WHERE t.id=h.task_id AND t.physician_id=h.physician_id AND t.patient_id IS NOT DISTINCT FROM h.patient_id
          AND t.updated_at=h.source_updated_at AND t.status NOT IN ('completed','cancelled')
          AND (t.patient_id IS NULL OR (p.physician_id=h.physician_id AND p.archived_at IS NULL)))
    )));
$$;
REVOKE ALL ON FUNCTION public.task_handoff_visible(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.task_handoff_visible(uuid) TO authenticated,service_role;
ALTER TABLE public.task_handoffs ENABLE ROW LEVEL SECURITY;
-- RETURNING checks the NEW row before a helper can find it in the table.
-- Direct ownership is sufficient; colleagues still need the scoped helper.
CREATE POLICY task_handoff_read ON public.task_handoffs FOR SELECT TO authenticated USING (physician_id=auth.uid() OR public.task_handoff_visible(id));
CREATE POLICY task_handoff_create ON public.task_handoffs FOR INSERT TO authenticated WITH CHECK (physician_id=auth.uid());
CREATE POLICY task_handoff_change ON public.task_handoffs FOR UPDATE TO authenticated
  USING (public.task_handoff_visible(id)) WITH CHECK (physician_id=auth.uid() OR assignee_id=auth.uid());
REVOKE ALL ON public.task_handoffs FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.task_handoffs TO authenticated,service_role;

CREATE FUNCTION public.guard_task_handoff() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  -- Account deletion alone may null a colleague reference. Preserve the
  -- clinician's record, revoke the handoff, and invalidate in-flight edits.
  IF TG_OP='UPDATE' AND coalesce(current_setting('app.allow_destructive_purge',true),'')='on'
    AND NEW.assignee_id IS NULL AND OLD.assignee_id IS NOT NULL
    AND (to_jsonb(NEW)-ARRAY['assignee_id','updated_at']) IS NOT DISTINCT FROM
        (to_jsonb(OLD)-ARRAY['assignee_id','updated_at']) THEN
    NEW.state:='cancelled'; NEW.version:=OLD.version+1;
    RETURN NEW;
  END IF;
  IF coalesce(current_setting('app.task_handoff_write',true),'')<>'on' THEN
    RAISE EXCEPTION 'use the task handoff workflow' USING ERRCODE='42501';
  END IF;
  IF TG_OP='INSERT' AND (NEW.physician_id IS DISTINCT FROM auth.uid() OR NEW.version<>1) THEN
    RAISE EXCEPTION 'only the task owner may assign a handoff' USING ERRCODE='42501';
  END IF;
  IF TG_OP='UPDATE' AND (NEW.id<>OLD.id OR NEW.task_id<>OLD.task_id OR NEW.physician_id<>OLD.physician_id
    OR NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.created_at<>OLD.created_at OR NEW.version<>OLD.version+1) THEN
    RAISE EXCEPTION 'handoff identity and version must be preserved' USING ERRCODE='42501';
  END IF;
  IF TG_OP='UPDATE' AND NEW.physician_id<>auth.uid() THEN
    IF OLD.assignee_id IS DISTINCT FROM auth.uid() OR
      (to_jsonb(NEW)-ARRAY['state','version','mutation_id','mutation_hash','updated_at']) IS DISTINCT FROM
      (to_jsonb(OLD)-ARRAY['state','version','mutation_id','mutation_hash','updated_at']) OR
      NEW.state NOT IN ('acknowledged','needs_attention','submitted') OR
      OLD.state IN ('accepted','cancelled') OR NOT public.task_handoff_visible(OLD.id) THEN
      RAISE EXCEPTION 'only the assigned workflow status may be changed' USING ERRCODE='42501';
    END IF;
  END IF;
  IF NEW.state<>'cancelled' AND NOT EXISTS (
    SELECT 1 FROM public.tasks t LEFT JOIN public.patients p ON p.id=t.patient_id
    WHERE t.id=NEW.task_id AND t.physician_id=NEW.physician_id AND t.patient_id IS NOT DISTINCT FROM NEW.patient_id
      AND t.updated_at=NEW.source_updated_at AND t.status NOT IN ('completed','cancelled')
      AND (t.patient_id IS NULL OR (p.physician_id=NEW.physician_id AND p.archived_at IS NULL))
  ) THEN RAISE EXCEPTION 'source task changed or chart is unavailable' USING ERRCODE='42501'; END IF;
  IF NEW.state<>'cancelled' AND (NEW.assignee_id=NEW.physician_id OR NEW.assignee_id IS NULL OR
    NOT private.is_practice_member(NEW.assignee_id,NEW.practice_id) OR
    NOT private.is_practice_member(NEW.physician_id,NEW.practice_id)) THEN
    RAISE EXCEPTION 'active practice members are required' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER guard_task_handoff BEFORE INSERT OR UPDATE ON public.task_handoffs FOR EACH ROW EXECUTE FUNCTION public.guard_task_handoff();
CREATE TRIGGER update_task_handoff_time BEFORE UPDATE ON public.task_handoffs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.task_handoff_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handoff_id uuid NOT NULL REFERENCES public.task_handoffs(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('assign','acknowledge','needs_attention','submit','accept','cancel')),
  version integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.task_handoff_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY task_handoff_event_read ON public.task_handoff_events FOR SELECT TO authenticated USING (public.task_handoff_visible(handoff_id));
CREATE POLICY task_handoff_event_create ON public.task_handoff_events FOR INSERT TO authenticated
  WITH CHECK (actor_id=auth.uid() AND public.task_handoff_visible(handoff_id));
REVOKE ALL ON public.task_handoff_events FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.task_handoff_events TO authenticated,service_role;
CREATE FUNCTION public.guard_task_handoff_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF coalesce(current_setting('app.task_handoff_write',true),'')<>'on' OR NEW.actor_id IS DISTINCT FROM auth.uid()
    OR NOT EXISTS(SELECT 1 FROM public.task_handoffs h WHERE h.id=NEW.handoff_id AND h.physician_id=NEW.physician_id
      AND h.patient_id IS NOT DISTINCT FROM NEW.patient_id AND h.version=NEW.version AND public.task_handoff_visible(h.id)) THEN
    RAISE EXCEPTION 'handoff event must match the current authorized workflow' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER guard_task_handoff_event BEFORE INSERT ON public.task_handoff_events FOR EACH ROW EXECUTE FUNCTION public.guard_task_handoff_event();

-- Only names of existing colleagues in practices the caller belongs to.
CREATE FUNCTION public.task_handoff_members() RETURNS TABLE(practice_id uuid,practice_name text,user_id uuid,member_role text,display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT p.id,p.name,m.user_id,m.role,coalesce(nullif(pr.full_name,''),m.user_id::text)
  FROM public.practice_members self JOIN public.practices p ON p.id=self.practice_id
  JOIN public.practice_members m ON m.practice_id=p.id AND m.is_active AND m.user_id<>auth.uid()
  JOIN public.users u ON u.id=m.user_id LEFT JOIN public.profiles pr ON pr.user_id=m.user_id
  WHERE self.user_id=auth.uid() AND self.is_active AND self.role IN ('owner','admin','provider')
  ORDER BY p.name,m.user_id LIMIT 201;
$$;
REVOKE ALL ON FUNCTION public.task_handoff_members() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.task_handoff_members() TO authenticated,service_role;

-- An exact membership check must not depend on the paginated options list.
CREATE FUNCTION public.task_handoff_eligible(practice uuid,colleague uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT colleague<>auth.uid() AND EXISTS (
    SELECT 1 FROM public.practice_members self JOIN public.practice_members m ON m.practice_id=self.practice_id
    JOIN public.users u ON u.id=m.user_id
    WHERE self.practice_id=practice AND self.user_id=auth.uid() AND self.is_active
      AND self.role IN ('owner','admin','provider') AND m.user_id=colleague AND m.is_active
  );
$$;
REVOKE ALL ON FUNCTION public.task_handoff_eligible(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.task_handoff_eligible(uuid,uuid) TO authenticated,service_role;

CREATE FUNCTION public.invalidate_task_handoff() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.physician_id IS DISTINCT FROM OLD.physician_id THEN
    DELETE FROM public.task_handoffs WHERE task_id=OLD.id;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER invalidate_task_handoff BEFORE UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.invalidate_task_handoff();
