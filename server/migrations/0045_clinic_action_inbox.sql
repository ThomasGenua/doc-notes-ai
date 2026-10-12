-- Invoker rights: a direct call observes the caller's existing source RLS.
-- Inside the narrowly scoped handoff predicate it observes the owner's source.
-- Object-store changes made outside this app are still checked on source open.
CREATE FUNCTION public.clinic_result_source_stamp(result uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=public AS $$
  SELECT CASE
    WHEN r.source_kind='lab' AND l.id IS NOT NULL THEN r.version::text||':'||encode(sha256(convert_to(to_jsonb(l)::text,'UTF8')),'hex')
    WHEN r.source_kind='document' AND d.id IS NOT NULL AND v.state='approved' AND v.source_path=d.file_path
      THEN r.version::text||':'||encode(sha256(convert_to(jsonb_build_object('document',to_jsonb(d),'review',to_jsonb(v))::text,'UTF8')),'hex')
    ELSE NULL END
  FROM public.result_followthrough r
  LEFT JOIN public.lab_results l ON r.source_kind='lab' AND l.id=r.source_id AND l.patient_id=r.patient_id AND l.physician_id=r.physician_id
  LEFT JOIN public.patient_documents d ON r.source_kind='document' AND d.id=r.source_id AND d.patient_id=r.patient_id AND d.physician_id=r.physician_id
  LEFT JOIN public.document_text_reviews v ON v.document_id=d.id AND v.patient_id=d.patient_id AND v.physician_id=d.physician_id
  WHERE r.id=result;
$$;
REVOKE ALL ON FUNCTION public.clinic_result_source_stamp(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.clinic_result_source_stamp(uuid) TO authenticated,service_role;

CREATE TABLE public.clinic_action_links (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  source_kind text NOT NULL CHECK(source_kind IN ('result','referral')),
  source_id uuid NOT NULL, source_stamp text NOT NULL,
  task_id uuid NOT NULL UNIQUE REFERENCES public.tasks(id) ON DELETE CASCADE,
  request_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(physician_id,source_kind,source_id)
);
ALTER TABLE public.clinic_action_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY action_link_owner ON public.clinic_action_links TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid());
REVOKE ALL ON public.clinic_action_links FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.clinic_action_links TO authenticated,service_role;
CREATE TRIGGER guard_action_link BEFORE INSERT OR UPDATE OR DELETE ON public.clinic_action_links FOR EACH ROW EXECUTE FUNCTION public.guard_connected_workflow();
CREATE FUNCTION public.guard_action_link_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND (to_jsonb(NEW)-ARRAY['source_stamp','request_hash']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['source_stamp','request_hash']) THEN
    RAISE EXCEPTION 'clinical link identity is immutable' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.tasks t WHERE t.id=NEW.task_id AND t.physician_id=NEW.physician_id AND t.patient_id=NEW.patient_id) OR
    NOT ((NEW.source_kind='result' AND EXISTS(SELECT 1 FROM public.result_followthrough r WHERE r.id=NEW.source_id AND r.patient_id=NEW.patient_id AND r.physician_id=NEW.physician_id AND public.clinic_result_source_stamp(r.id)=NEW.source_stamp)) OR
         (NEW.source_kind='referral' AND EXISTS(SELECT 1 FROM public.referrals r WHERE r.id=NEW.source_id AND r.patient_id=NEW.patient_id AND r.physician_id=NEW.physician_id AND r.updated_at::text=NEW.source_stamp))) THEN
    RAISE EXCEPTION 'task and current source must belong to the same chart' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_action_link_identity BEFORE INSERT OR UPDATE ON public.clinic_action_links FOR EACH ROW EXECUTE FUNCTION public.guard_action_link_identity();

CREATE TABLE public.clinic_work_coverage (
  physician_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  backup_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  starts_on date NOT NULL, ends_on date NOT NULL CHECK(ends_on>=starts_on),
  enabled boolean NOT NULL DEFAULT true,
  version integer NOT NULL CHECK(version>0), mutation_id uuid NOT NULL, mutation_hash text NOT NULL,
  CHECK(backup_id<>physician_id)
);
ALTER TABLE public.clinic_work_coverage ENABLE ROW LEVEL SECURITY;
CREATE POLICY coverage_read ON public.clinic_work_coverage FOR SELECT TO authenticated USING(physician_id=auth.uid() OR (private.is_practice_member(auth.uid(),practice_id) AND private.is_practice_member(physician_id,practice_id)));
CREATE POLICY coverage_write ON public.clinic_work_coverage FOR ALL TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid());
REVOKE ALL ON public.clinic_work_coverage FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.clinic_work_coverage TO authenticated,service_role;
CREATE FUNCTION public.guard_clinic_coverage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' AND coalesce(current_setting('app.allow_destructive_purge',true),'')='on' THEN RETURN OLD; END IF;
  IF coalesce(current_setting('app.connected_workflow_write',true),'')<>'on' THEN RAISE EXCEPTION 'use the clinic coverage workflow' USING ERRCODE='42501'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF NEW.physician_id<>auth.uid() OR (NEW.enabled AND NOT public.task_handoff_eligible(NEW.practice_id,NEW.backup_id)) OR
    (TG_OP='UPDATE' AND (NEW.physician_id<>OLD.physician_id OR NEW.version<>OLD.version+1)) THEN
    RAISE EXCEPTION 'active colleagues and current coverage version required' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_clinic_coverage BEFORE INSERT OR UPDATE OR DELETE ON public.clinic_work_coverage FOR EACH ROW EXECUTE FUNCTION public.guard_clinic_coverage();

-- The original source changing suspends staff access until the clinician
-- reviews the source, refreshes the linked task and explicitly shares it again.
CREATE FUNCTION public.clinic_link_current(task uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT NOT EXISTS(SELECT 1 FROM public.clinic_action_links l WHERE l.task_id=task AND NOT (
    (l.source_kind='result' AND EXISTS(SELECT 1 FROM public.result_followthrough r WHERE r.id=l.source_id AND r.patient_id=l.patient_id AND r.physician_id=l.physician_id AND public.clinic_result_source_stamp(r.id)=l.source_stamp)) OR
    (l.source_kind='referral' AND EXISTS(SELECT 1 FROM public.referrals r WHERE r.id=l.source_id AND r.patient_id=l.patient_id AND r.physician_id=l.physician_id AND r.updated_at::text=l.source_stamp))
  ));
$$;
REVOKE ALL ON FUNCTION public.clinic_link_current(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.clinic_link_current(uuid) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.task_handoff_visible(handoff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT EXISTS(SELECT 1 FROM public.task_handoffs h WHERE h.id=handoff AND (
    h.physician_id=auth.uid() OR (h.assignee_id=auth.uid() AND h.state<>'cancelled'
      AND private.is_practice_member(auth.uid(),h.practice_id) AND private.is_practice_member(h.physician_id,h.practice_id)
      AND public.clinic_link_current(h.task_id)
      AND EXISTS(SELECT 1 FROM public.tasks t LEFT JOIN public.patients p ON p.id=t.patient_id WHERE t.id=h.task_id
        AND t.physician_id=h.physician_id AND t.patient_id IS NOT DISTINCT FROM h.patient_id AND t.updated_at=h.source_updated_at
        AND t.status NOT IN ('completed','cancelled') AND (t.patient_id IS NULL OR (p.physician_id=h.physician_id AND p.archived_at IS NULL))))));
$$;

CREATE FUNCTION public.guard_linked_task_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.status IS DISTINCT FROM OLD.status OR NEW.due_date IS DISTINCT FROM OLD.due_date)
    AND NOT public.clinic_link_current(OLD.id) THEN
    RAISE EXCEPTION 'review and refresh the changed source before progressing its task' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_linked_task_progress BEFORE UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.guard_linked_task_progress();
