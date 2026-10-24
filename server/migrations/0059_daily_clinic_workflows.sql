-- Conversations keep their original messages. Read receipts are not resolution.
ALTER TABLE public.portal_messages ADD COLUMN thread_root_id uuid;
WITH RECURSIVE roots AS (
  SELECT id,id AS root FROM public.portal_messages WHERE reply_to_message_id IS NULL
  UNION ALL SELECT m.id,r.root FROM public.portal_messages m JOIN roots r ON m.reply_to_message_id=r.id
) UPDATE public.portal_messages m SET thread_root_id=r.root FROM roots r WHERE m.id=r.id;
ALTER TABLE public.portal_messages ALTER COLUMN thread_root_id SET NOT NULL;
ALTER TABLE public.portal_messages ADD FOREIGN KEY(thread_root_id) REFERENCES public.portal_messages(id) ON DELETE CASCADE;
CREATE INDEX portal_thread_history ON public.portal_messages(physician_id,thread_root_id,created_at,id);
CREATE FUNCTION public.guard_portal_thread() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.thread_root_id IS DISTINCT FROM OLD.thread_root_id THEN RAISE EXCEPTION 'conversation identity is immutable' USING ERRCODE='42501'; END IF;
  ELSIF NEW.reply_to_message_id IS NULL THEN NEW.thread_root_id:=NEW.id;
  ELSE
    SELECT thread_root_id INTO NEW.thread_root_id FROM public.portal_messages WHERE id=NEW.reply_to_message_id AND patient_id=NEW.patient_id AND physician_id=NEW.physician_id;
    IF NEW.thread_root_id IS NULL THEN RAISE EXCEPTION 'incoming conversation unavailable' USING ERRCODE='42501'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_portal_thread BEFORE INSERT OR UPDATE ON public.portal_messages FOR EACH ROW EXECUTE FUNCTION public.guard_portal_thread();

CREATE TABLE public.portal_conversation_work (
  id uuid PRIMARY KEY REFERENCES public.portal_messages(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'needs_action' CHECK(state IN ('needs_action','waiting_patient','resolved')),
  handled_count integer NOT NULL DEFAULT 0,
  draft text NOT NULL DEFAULT '' CHECK(length(draft)<=3000),
  outcome text NOT NULL DEFAULT '' CHECK(length(outcome)<=2000),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.expected_results (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  title text NOT NULL CHECK(length(title) BETWEEN 1 AND 200),
  requested_on date NOT NULL, expected_on date NOT NULL CHECK(expected_on>=requested_on),
  state text NOT NULL DEFAULT 'awaiting' CHECK(state IN ('awaiting','matched','cancelled')),
  plan text NOT NULL DEFAULT '' CHECK(length(plan)<=3000),
  source_kind text CHECK(source_kind IN ('lab','document')),
  source_id uuid, source_hash text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX expected_results_queue ON public.expected_results(physician_id,state,expected_on,id);
CREATE TABLE public.daily_workflow_events (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  kind text NOT NULL, record_id uuid NOT NULL, request_hash text NOT NULL,
  details jsonb NOT NULL, response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX daily_workflow_history ON public.daily_workflow_events(physician_id,kind,record_id,created_at,id);

ALTER TABLE public.patient_documents ADD COLUMN withdrawn_at timestamptz;
CREATE TABLE public.document_filing_corrections (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  document_id uuid NOT NULL UNIQUE REFERENCES public.patient_documents(id) ON DELETE CASCADE,
  intake_id uuid NOT NULL REFERENCES public.document_intakes(id) ON DELETE CASCADE,
  file_path text NOT NULL, reason text NOT NULL CHECK(length(reason) BETWEEN 5 AND 2000),
  impact jsonb NOT NULL, request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Owner-only correction history may deliberately inspect quarantined metadata.
-- Ordinary chart queries, including source resolution, cannot see the copy.
CREATE POLICY withdrawn_documents ON public.patient_documents AS RESTRICTIVE FOR SELECT TO authenticated
  USING(withdrawn_at IS NULL OR current_setting('app.document_correction_read',true)='on');
CREATE FUNCTION public.guard_document_withdrawal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at AND
     (TG_OP='INSERT' OR OLD.withdrawn_at IS NOT NULL OR current_setting('app.document_correction_write',true) IS DISTINCT FROM 'on') THEN
    RAISE EXCEPTION 'use the audited filing correction workflow' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_document_withdrawal BEFORE INSERT OR UPDATE ON public.patient_documents FOR EACH ROW EXECUTE FUNCTION public.guard_document_withdrawal();
CREATE OR REPLACE FUNCTION public.guard_intake_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id<>OLD.id OR NEW.physician_id<>OLD.physician_id OR NEW.source_path<>OLD.source_path OR NEW.source_hash<>OLD.source_hash OR NEW.source_etag<>OLD.source_etag OR NEW.page_count<>OLD.page_count OR NEW.version<>OLD.version+1 OR
     (OLD.state<>'held' AND NOT(OLD.state='filed' AND NEW.state='held' AND current_setting('app.document_correction_write',true)='on')) THEN
    RAISE EXCEPTION 'intake identity and completed intake are immutable' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['portal_conversation_work','expected_results','daily_workflow_events','document_filing_corrections'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY own_workflow ON public.%I TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid())',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('GRANT SELECT,INSERT,DELETE ON public.%I TO authenticated,service_role',t);
    EXECUTE format('CREATE TRIGGER guard_connected_workflow BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_connected_workflow()',t);
  END LOOP;
END $$;
GRANT UPDATE ON public.portal_conversation_work,public.expected_results TO authenticated,service_role;
CREATE FUNCTION public.guard_daily_work_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.id,NEW.physician_id,NEW.patient_id) IS DISTINCT FROM ROW(OLD.id,OLD.physician_id,OLD.patient_id) OR NEW.version<>OLD.version+1 THEN
    RAISE EXCEPTION 'workflow identity and next version required' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_daily_work_version BEFORE UPDATE ON public.portal_conversation_work FOR EACH ROW EXECUTE FUNCTION public.guard_daily_work_version();
CREATE TRIGGER guard_daily_work_version BEFORE UPDATE ON public.expected_results FOR EACH ROW EXECUTE FUNCTION public.guard_daily_work_version();

CREATE POLICY withdrawn_document_text ON public.document_text_reviews AS RESTRICTIVE FOR SELECT TO authenticated
  USING(EXISTS(SELECT 1 FROM public.patient_documents d WHERE d.id=document_id AND d.withdrawn_at IS NULL));
-- Only a boolean is exposed, never the other chart or correction reason.
CREATE FUNCTION public.portal_message_withdrawn(root_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT EXISTS(SELECT 1 FROM public.document_message_releases m JOIN public.document_action_reviews r ON r.id=m.review_id
    JOIN public.document_filing_corrections c ON c.document_id=r.document_id WHERE m.message_id=root_id)
$$;
REVOKE ALL ON FUNCTION public.portal_message_withdrawn(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.portal_message_withdrawn(uuid) TO authenticated,service_role;
CREATE POLICY withdrawn_message_source ON public.portal_messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING(NOT public.portal_message_withdrawn(thread_root_id));
