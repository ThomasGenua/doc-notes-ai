-- Clinical content stays in owner-scoped workflows; no generic data endpoints.
ALTER TABLE public.portal_messages ADD COLUMN reply_to_message_id uuid REFERENCES public.portal_messages(id) ON DELETE CASCADE;
CREATE INDEX portal_message_replies ON public.portal_messages(reply_to_message_id) WHERE reply_to_message_id IS NOT NULL;
CREATE TABLE public.document_message_releases (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  review_id uuid NOT NULL REFERENCES public.document_action_reviews(id) ON DELETE CASCADE,
  action_id uuid NOT NULL,
  message_id uuid NOT NULL UNIQUE REFERENCES public.portal_messages(id) ON DELETE CASCADE,
  source_hash text NOT NULL, request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(review_id,action_id)
);
CREATE TABLE public.document_intakes (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  file_name text NOT NULL, source_path text NOT NULL, source_etag text NOT NULL,
  source_hash text NOT NULL, page_count integer NOT NULL CHECK(page_count BETWEEN 1 AND 20),
  pages jsonb NOT NULL DEFAULT '[]',
  draft jsonb NOT NULL DEFAULT '{}', draft_mutation_id uuid, draft_request_hash text,
  state text NOT NULL DEFAULT 'held' CHECK(state IN ('held','filed','dismissed')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(physician_id,source_path)
);
CREATE TABLE public.document_message_drafts (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  review_id uuid NOT NULL REFERENCES public.document_action_reviews(id) ON DELETE CASCADE,
  action_id uuid NOT NULL, subject text NOT NULL, content text NOT NULL,
  version integer NOT NULL DEFAULT 1, mutation_id uuid NOT NULL, request_hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(review_id,action_id)
);
CREATE TABLE public.document_intake_filings (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  intake_id uuid NOT NULL REFERENCES public.document_intakes(id) ON DELETE CASCADE,
  document_id uuid NOT NULL UNIQUE REFERENCES public.patient_documents(id) ON DELETE CASCADE,
  page_numbers integer[] NOT NULL, source_hash text NOT NULL, output_hash text NOT NULL,
  request_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX document_intake_queue ON public.document_intakes(physician_id,state,id);
CREATE INDEX document_intake_duplicates ON public.document_intakes(physician_id,source_hash);
CREATE INDEX document_intake_filing_history ON public.document_intake_filings(physician_id,intake_id,created_at);
CREATE INDEX document_intake_filing_duplicates ON public.document_intake_filings(physician_id,source_hash);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['document_message_releases','document_message_drafts','document_intakes','document_intake_filings'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY own_workflow ON public.%I TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid())',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('GRANT SELECT,INSERT,DELETE ON public.%I TO authenticated,service_role',t);
    EXECUTE format('CREATE TRIGGER guard_connected_workflow BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_connected_workflow()',t);
  END LOOP;
END $$;
GRANT UPDATE ON public.document_intakes TO authenticated,service_role;
-- An unassigned intake deliberately has no patient_id. Do not pass it through
-- the chart-bound guard or invent a patient solely to satisfy that guard.
DROP TRIGGER guard_connected_workflow ON public.document_intakes;
CREATE FUNCTION public.guard_unassigned_intake() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF public.destructive_purge_allowed() THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'retain incoming originals; dismiss the intake' USING ERRCODE='42501';
  END IF;
  IF current_setting('app.connected_workflow_write',true) IS DISTINCT FROM 'on' OR NEW.physician_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'owner-scoped intake workflow required' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_unassigned_intake BEFORE INSERT OR UPDATE OR DELETE ON public.document_intakes FOR EACH ROW EXECUTE FUNCTION public.guard_unassigned_intake();
GRANT UPDATE ON public.document_message_drafts TO authenticated,service_role;
CREATE FUNCTION public.guard_document_message_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND (ROW(NEW.id,NEW.physician_id,NEW.patient_id,NEW.review_id,NEW.action_id) IS DISTINCT FROM ROW(OLD.id,OLD.physician_id,OLD.patient_id,OLD.review_id,OLD.action_id) OR NEW.version<>OLD.version+1) THEN
    RAISE EXCEPTION 'message draft identity and next version required' USING ERRCODE='42501';
  END IF;
  IF EXISTS(SELECT 1 FROM public.document_message_releases WHERE review_id=NEW.review_id AND action_id=NEW.action_id) THEN
    RAISE EXCEPTION 'released draft cannot change' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_document_message_draft BEFORE INSERT OR UPDATE ON public.document_message_drafts FOR EACH ROW EXECUTE FUNCTION public.guard_document_message_draft();

CREATE FUNCTION public.guard_intake_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id<>OLD.id OR NEW.physician_id<>OLD.physician_id OR NEW.source_path<>OLD.source_path OR NEW.source_hash<>OLD.source_hash OR NEW.source_etag<>OLD.source_etag OR NEW.page_count<>OLD.page_count OR NEW.version<>OLD.version+1 OR OLD.state<>'held' THEN
    RAISE EXCEPTION 'intake identity and completed intake are immutable' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_intake_identity BEFORE UPDATE ON public.document_intakes FOR EACH ROW EXECUTE FUNCTION public.guard_intake_identity();

-- Read receipt means the recipient account opened this message, not that the
-- patient understood it. A physician must not manufacture a patient's receipt.
CREATE FUNCTION public.guard_portal_message_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent public.portal_messages;
BEGIN
  IF public.destructive_purge_allowed() THEN RETURN coalesce(NEW,OLD); END IF;
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'retain portal correspondence' USING ERRCODE='42501'; END IF;
  IF TG_OP='UPDATE' THEN
    IF ROW(NEW.id,NEW.patient_id,NEW.physician_id,NEW.sender_type,NEW.subject,NEW.content,NEW.created_at,NEW.reply_to_message_id)
       IS DISTINCT FROM ROW(OLD.id,OLD.patient_id,OLD.physician_id,OLD.sender_type,OLD.subject,OLD.content,OLD.created_at,OLD.reply_to_message_id) THEN
      RAISE EXCEPTION 'message content and reply identity are immutable' USING ERRCODE='42501';
    END IF;
    IF ROW(NEW.is_read,NEW.read_at) IS DISTINCT FROM ROW(OLD.is_read,OLD.read_at) THEN
      IF NOT coalesce((OLD.sender_type='patient' AND OLD.physician_id=auth.uid()) OR
        (OLD.sender_type='physician' AND OLD.patient_id=private.current_portal_patient_id()),false) THEN
        RAISE EXCEPTION 'only recipient may record reading' USING ERRCODE='42501';
      END IF;
      IF OLD.is_read IS TRUE THEN NEW.is_read:=true; NEW.read_at:=OLD.read_at;
      ELSE NEW.is_read:=true; NEW.read_at:=now(); END IF;
    END IF;
  ELSE
    NEW.is_read:=false; NEW.read_at:=NULL; NEW.created_at:=now();
    IF NEW.reply_to_message_id IS NOT NULL THEN
      SELECT * INTO parent FROM public.portal_messages WHERE id=NEW.reply_to_message_id;
      IF parent.id IS NULL OR parent.patient_id<>NEW.patient_id OR parent.physician_id<>NEW.physician_id OR parent.sender_type=NEW.sender_type THEN
        RAISE EXCEPTION 'reply must target an incoming message in this patient conversation' USING ERRCODE='42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_portal_message_evidence BEFORE INSERT OR UPDATE OR DELETE ON public.portal_messages FOR EACH ROW EXECUTE FUNCTION public.guard_portal_message_evidence();
