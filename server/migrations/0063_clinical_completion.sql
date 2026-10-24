-- Local workflow records only. No prescription, referral or EMR transmission.
CREATE TABLE public.care_cases (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('discharge','renewal','condition','referral')),
  title text NOT NULL CHECK(length(title) BETWEEN 1 AND 180),
  state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','closed')),
  due_on date,
  payload jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX care_case_queue ON public.care_cases(physician_id,state,due_on,id);
CREATE TABLE public.care_case_tasks (
  id uuid PRIMARY KEY REFERENCES public.tasks(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  case_id uuid NOT NULL REFERENCES public.care_cases(id) ON DELETE CASCADE,
  item_id uuid NOT NULL,
  case_version integer NOT NULL,
  source_stamps jsonb NOT NULL,
  UNIQUE(case_id,item_id)
);
CREATE TABLE public.care_catalog (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  family_id uuid NOT NULL,
  version integer NOT NULL CHECK(version>0),
  kind text NOT NULL CHECK(kind IN ('form','referral')),
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 180),
  source_url text NOT NULL,
  revision text NOT NULL,
  verified_on date NOT NULL,
  template_id uuid REFERENCES public.clinic_pdf_templates(id) ON DELETE CASCADE,
  requirements jsonb NOT NULL DEFAULT '[]',
  withdrawn boolean NOT NULL DEFAULT false,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(physician_id,family_id,version)
);
ALTER TABLE public.care_catalog ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_catalog ON public.care_catalog TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid());
REVOKE ALL ON public.care_catalog FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.care_catalog TO authenticated,service_role;
CREATE FUNCTION public.guard_care_catalog() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' AND current_setting('app.allow_destructive_purge',true)='on' THEN RETURN OLD; END IF;
  IF TG_OP='DELETE' OR current_setting('app.connected_workflow_write',true) IS DISTINCT FROM 'on' OR NEW.physician_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'use the catalog workflow' USING ERRCODE='42501';
  END IF;
  IF TG_OP='UPDATE' AND (to_jsonb(NEW)-'withdrawn') IS DISTINCT FROM (to_jsonb(OLD)-'withdrawn') THEN
    RAISE EXCEPTION 'catalog versions are immutable' USING ERRCODE='42501';
  END IF;
  IF TG_OP='UPDATE' AND OLD.withdrawn THEN RAISE EXCEPTION 'withdrawal is final for this version' USING ERRCODE='42501'; END IF;
  IF NEW.template_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.clinic_pdf_templates t WHERE t.id=NEW.template_id AND t.physician_id=NEW.physician_id) THEN
    RAISE EXCEPTION 'owned blank template required' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_care_catalog BEFORE INSERT OR UPDATE OR DELETE ON public.care_catalog FOR EACH ROW EXECUTE FUNCTION public.guard_care_catalog();
CREATE TABLE public.result_message_releases (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  result_id uuid NOT NULL REFERENCES public.result_followthrough(id) ON DELETE CASCADE,
  draft_version integer NOT NULL,
  message_id uuid NOT NULL REFERENCES public.portal_messages(id) ON DELETE CASCADE,
  source_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(result_id,draft_version)
);
CREATE TABLE public.result_contact_work (
  id uuid PRIMARY KEY REFERENCES public.result_followthrough(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  follow_up_on date,
  state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','resolved')),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['care_cases','care_case_tasks','result_message_releases','result_contact_work'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY own_workflow ON public.%I TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid())',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated,service_role',t);
    EXECUTE format('CREATE TRIGGER guard_connected_workflow BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_connected_workflow()',t);
    IF t NOT IN ('result_message_releases','care_case_tasks') THEN
      EXECUTE format('CREATE TRIGGER guard_daily_work_version BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_daily_work_version()',t);
    END IF;
  END LOOP;
END $$;
CREATE FUNCTION public.care_case_withdrawn(case_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT EXISTS(SELECT 1 FROM public.care_cases c, jsonb_array_elements(c.payload->'sources') s
    JOIN public.document_filing_corrections d ON s->>'kind'='document' AND d.document_id::text=s->>'id'
    WHERE c.id=case_id);
$$;
REVOKE ALL ON FUNCTION public.care_case_withdrawn(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.care_case_withdrawn(uuid) TO authenticated,service_role;
CREATE FUNCTION public.care_source_stamp(kind text, source_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE
    WHEN kind='document' THEN public.clinic_document_source_stamp(source_id)
    WHEN kind='note' THEN (SELECT encode(sha256(convert_to(jsonb_build_object('note',to_jsonb(n),'addenda',
      (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.note_addenda a WHERE a.note_id=n.id))::text,'UTF8')),'hex')
      FROM public.patient_notes n WHERE n.id=source_id AND (n.signed_at IS NOT NULL OR n.status='approved'))
    WHEN kind='lab' THEN (SELECT encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') FROM public.lab_results r WHERE r.id=source_id)
    WHEN kind='prescription' THEN (SELECT encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') FROM public.prescriptions r WHERE r.id=source_id)
    WHEN kind='referral' THEN (SELECT encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') FROM public.referrals r WHERE r.id=source_id)
    ELSE NULL END
$$;
REVOKE ALL ON FUNCTION public.care_source_stamp(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.care_source_stamp(text,uuid) TO authenticated,service_role;
-- Preserve the existing result/referral/document guards and add workspace lineage.
CREATE OR REPLACE FUNCTION public.clinic_link_current(task uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT NOT EXISTS(SELECT 1 FROM public.clinic_action_links l WHERE l.task_id=task AND NOT (
    (l.source_kind='result' AND EXISTS(SELECT 1 FROM public.result_followthrough r WHERE r.id=l.source_id AND r.patient_id=l.patient_id AND r.physician_id=l.physician_id AND public.clinic_result_source_stamp(r.id)=l.source_stamp)) OR
    (l.source_kind='referral' AND EXISTS(SELECT 1 FROM public.referrals r WHERE r.id=l.source_id AND r.patient_id=l.patient_id AND r.physician_id=l.physician_id AND r.updated_at::text=l.source_stamp))
  )) AND NOT EXISTS(SELECT 1 FROM public.document_action_receipts r WHERE r.task_id=task
    AND r.source_stamp IS DISTINCT FROM public.clinic_document_source_stamp(r.document_id))
  AND NOT EXISTS(
    SELECT 1 FROM public.care_case_tasks l LEFT JOIN public.care_cases c ON c.id=l.case_id
    WHERE l.id=task AND (c.id IS NULL OR c.version<>l.case_version OR public.care_case_withdrawn(c.id)
      OR EXISTS(SELECT 1 FROM jsonb_array_elements(l.source_stamps) s
        WHERE (s->>'stamp') IS DISTINCT FROM public.care_source_stamp(s->>'kind',(s->>'id')::uuid)))
  );
$$;
REVOKE ALL ON FUNCTION public.clinic_link_current(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.clinic_link_current(uuid) TO authenticated,service_role;
-- A withdrawn document must also hide result-response conversations derived from it.
CREATE OR REPLACE FUNCTION public.portal_message_withdrawn(root_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT EXISTS(SELECT 1 FROM public.document_message_releases m JOIN public.document_action_reviews r ON r.id=m.review_id
    JOIN public.document_filing_corrections c ON c.document_id=r.document_id WHERE m.message_id=root_id)
  OR EXISTS(SELECT 1 FROM public.result_message_releases m JOIN public.result_followthrough r ON r.id=m.result_id
    JOIN public.document_filing_corrections c ON r.source_kind='document' AND c.document_id=r.source_id WHERE m.message_id=root_id)
$$;
-- Extend pre-visit lineage without changing the existing function identity used
-- by source selection/export. A derived task or patient reply can carry bad text.
CREATE OR REPLACE FUNCTION public.clinic_brief_uses_withdrawn_source(brief_sources jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT EXISTS(SELECT 1 FROM public.document_filing_corrections c WHERE c.physician_id=auth.uid() AND (
    brief_sources @> jsonb_build_array(jsonb_build_object('id',c.document_id,'type','imported-document'))
    OR EXISTS(SELECT 1 FROM public.document_action_receipts a WHERE a.document_id=c.document_id
      AND brief_sources @> jsonb_build_array(jsonb_build_object('id',a.task_id,'type','task')))
    OR EXISTS(SELECT 1 FROM public.care_case_tasks l JOIN public.care_cases w ON w.id=l.case_id
      WHERE w.payload->'sources' @> jsonb_build_array(jsonb_build_object('kind','document','id',c.document_id))
      AND brief_sources @> jsonb_build_array(jsonb_build_object('id',l.id,'type','task')))
    OR EXISTS(SELECT 1 FROM public.document_action_reviews r JOIN public.document_message_releases d ON d.review_id=r.id
      JOIN public.portal_messages m ON m.thread_root_id=d.message_id WHERE r.document_id=c.document_id
      AND brief_sources @> jsonb_build_array(jsonb_build_object('id',m.id,'type','patient-message')))
    OR EXISTS(SELECT 1 FROM public.result_followthrough r JOIN public.result_message_releases d ON d.result_id=r.id
      JOIN public.portal_messages m ON m.thread_root_id=d.message_id WHERE r.source_kind='document' AND r.source_id=c.document_id
      AND brief_sources @> jsonb_build_array(jsonb_build_object('id',m.id,'type','patient-message')))
  ));
$$;
