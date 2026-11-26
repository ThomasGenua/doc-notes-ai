-- Inbound fax and lab results enter the existing holding queue.
--
-- Nothing here is a second intake pipeline. `document_intakes` stays the one
-- owner-scoped queue; these columns say where an item came from, which provider
-- message (or HL7 control id) produced it, and which earlier item it duplicates.
-- A row that arrived automatically is never filed and never assigned to a
-- patient: the queue has no patient column, and filing still requires the
-- existing explicit patient verification in clinical/connected/document-intake.ts.

-- Delivery receipts can say "delivered", which the outbound ledger written by
-- /fax/send never claimed. The provider's own reason code is kept beside the
-- status; it is never used to retry a send automatically.
ALTER TABLE public.fax_jobs DROP CONSTRAINT IF EXISTS fax_jobs_status_check;
ALTER TABLE public.fax_jobs ADD CONSTRAINT fax_jobs_status_check
  CHECK (status IN ('queued', 'sending', 'sent', 'delivered', 'failed'));
ALTER TABLE public.fax_jobs
  ADD COLUMN IF NOT EXISTS provider_reason_code text,
  ADD COLUMN IF NOT EXISTS provider_status_at timestamptz;

ALTER TABLE public.document_intakes
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'upload',
  ADD COLUMN IF NOT EXISTS source_ref text,
  ADD COLUMN IF NOT EXISTS sender_fax text,
  ADD COLUMN IF NOT EXISTS received_at timestamptz,
  ADD COLUMN IF NOT EXISTS source_meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS duplicate_of_intake_id uuid REFERENCES public.document_intakes(id) ON DELETE SET NULL;

ALTER TABLE public.document_intakes DROP CONSTRAINT IF EXISTS document_intakes_source;
ALTER TABLE public.document_intakes ADD CONSTRAINT document_intakes_source
  CHECK (source IN ('upload', 'efax', 'hl7'));

ALTER TABLE public.document_intakes DROP CONSTRAINT IF EXISTS document_intakes_sender_fax;
ALTER TABLE public.document_intakes ADD CONSTRAINT document_intakes_sender_fax
  CHECK (sender_fax IS NULL OR sender_fax ~ '^[0-9]{10,11}$');

ALTER TABLE public.document_intakes DROP CONSTRAINT IF EXISTS document_intakes_not_self_duplicate;
ALTER TABLE public.document_intakes ADD CONSTRAINT document_intakes_not_self_duplicate
  CHECK (duplicate_of_intake_id IS NULL OR duplicate_of_intake_id <> id);

-- A fax is a PDF and a lab result is not. page_count is therefore nullable, but
-- only for the source that has no pages; the existing upload/fax contract keeps
-- its 1..20 bound.
ALTER TABLE public.document_intakes ALTER COLUMN page_count DROP NOT NULL;
ALTER TABLE public.document_intakes DROP CONSTRAINT IF EXISTS document_intakes_page_count_by_source;
ALTER TABLE public.document_intakes ADD CONSTRAINT document_intakes_page_count_by_source
  CHECK ((source = 'hl7' AND page_count IS NULL)
      OR (source IN ('upload', 'efax') AND page_count BETWEEN 1 AND 20));

-- A provider retry must return the item it already created. The unique index is
-- the last line of defence when two webhook deliveries race past the read.
CREATE UNIQUE INDEX IF NOT EXISTS document_intake_source_ref
  ON public.document_intakes(physician_id, source, source_ref)
  WHERE source_ref IS NOT NULL;

CREATE INDEX IF NOT EXISTS document_intake_received
  ON public.document_intakes(physician_id, received_at DESC)
  WHERE received_at IS NOT NULL;

-- Source metadata is evidence, not a draft. Keep it out of the generic update
-- path along with the identities it describes.
CREATE OR REPLACE FUNCTION public.guard_intake_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id<>OLD.id OR NEW.physician_id<>OLD.physician_id OR NEW.source_path<>OLD.source_path OR NEW.source_hash<>OLD.source_hash OR NEW.source_etag<>OLD.source_etag OR NEW.page_count IS DISTINCT FROM OLD.page_count OR NEW.version<>OLD.version+1 OR OLD.state<>'held'
     OR NEW.source<>OLD.source OR NEW.source_ref IS DISTINCT FROM OLD.source_ref
     OR NEW.sender_fax IS DISTINCT FROM OLD.sender_fax
     OR NEW.received_at IS DISTINCT FROM OLD.received_at
     OR NEW.source_meta IS DISTINCT FROM OLD.source_meta
     OR NEW.duplicate_of_intake_id IS DISTINCT FROM OLD.duplicate_of_intake_id THEN
    RAISE EXCEPTION 'intake identity and completed intake are immutable' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;

-- The raw HL7 message is the lab feed's evidence. It is stored separately from
-- the intake row so the queue can be dismissed without erasing what arrived,
-- and it is insert-only: no application path may rewrite or delete it except
-- the account-deletion purge that the platform already authorises.
CREATE TABLE IF NOT EXISTS public.inbound_hl7_messages (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  control_id text NOT NULL,
  message_type text NOT NULL,
  source_hash text NOT NULL,
  raw_hash text NOT NULL,
  raw_message text NOT NULL CHECK (length(raw_message) BETWEEN 1 AND 1048576),
  ordering_provider text,
  result_status text,
  patient_health_number text,
  patient_surname text,
  patient_date_of_birth text,
  matched_patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  unmatched_reason text,
  intake_id uuid REFERENCES public.document_intakes(id) ON DELETE SET NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (physician_id, control_id)
);

CREATE INDEX IF NOT EXISTS inbound_hl7_source_hash
  ON public.inbound_hl7_messages(physician_id, source_hash);

ALTER TABLE public.inbound_hl7_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_inbound_hl7 ON public.inbound_hl7_messages;
CREATE POLICY own_inbound_hl7 ON public.inbound_hl7_messages
  FOR SELECT TO authenticated USING (physician_id = auth.uid());
DROP POLICY IF EXISTS insert_inbound_hl7 ON public.inbound_hl7_messages;
CREATE POLICY insert_inbound_hl7 ON public.inbound_hl7_messages
  FOR INSERT TO authenticated WITH CHECK (physician_id = auth.uid());

REVOKE ALL ON public.inbound_hl7_messages FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.inbound_hl7_messages TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guard_inbound_hl7_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF public.destructive_purge_allowed() THEN RETURN coalesce(NEW, OLD); END IF;
  RAISE EXCEPTION 'raw inbound laboratory messages are immutable' USING ERRCODE='42501';
END $$;

DROP TRIGGER IF EXISTS guard_inbound_hl7_immutable ON public.inbound_hl7_messages;
CREATE TRIGGER guard_inbound_hl7_immutable
  BEFORE UPDATE OR DELETE ON public.inbound_hl7_messages
  FOR EACH ROW EXECUTE FUNCTION public.guard_inbound_hl7_immutable();

COMMENT ON COLUMN public.document_intakes.source IS
  'upload = clinician upload; efax = inbound fax webhook/poller; hl7 = inbound HL7 result. Automatic sources are held, never filed.';
COMMENT ON COLUMN public.document_intakes.duplicate_of_intake_id IS
  'Set when source_hash matched an earlier holding item. The duplicate is kept and linked; it is not dropped or re-filed.';
COMMENT ON TABLE public.inbound_hl7_messages IS
  'Insert-only raw HL7 v2 messages received from a lab interface. PHI. Readable only by the physician whose lab key received it.';
