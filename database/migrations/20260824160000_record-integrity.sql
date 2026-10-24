-- Record integrity: signed notes are immutable, patients are archived rather
-- than deleted, and the multi-write workflows the browser used to coordinate
-- become one transaction with an idempotency key.
--
-- The previous clinic-day work stopped a visit from falling apart in React
-- state. This migration stops the chart from being silently rewritten after
-- the fact: an approved note that can still be edited is not a signed record,
-- and a "deleted" patient whose notes CASCADE away is not a legal archive.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Escape hatch for test cleanup and account closure. Triggers honour this
-- GUC; nothing in the clinician UI sets it.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.destructive_purge_allowed()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT current_setting('app.allow_destructive_purge', true) = 'on';
$$;

REVOKE ALL ON FUNCTION public.destructive_purge_allowed() FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Signed notes: identity of the signature, a hash of the clinical content,
-- and a version for optimistic concurrency.
-- ---------------------------------------------------------------------------

ALTER TABLE public.patient_notes
  ADD COLUMN IF NOT EXISTS signed_at timestamptz,
  ADD COLUMN IF NOT EXISTS signed_by uuid REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS content_hash text,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

COMMENT ON COLUMN public.patient_notes.signed_at IS
  'When the note was approved. Once set, clinical columns cannot change.';
COMMENT ON COLUMN public.patient_notes.content_hash IS
  'SHA-256 of the clinical columns at sign time. Detects silent rewrites.';
COMMENT ON COLUMN public.patient_notes.version IS
  'Monotonic. Clients MUST predicate updates on the version they loaded.';

CREATE OR REPLACE FUNCTION public.patient_note_content_hash(n public.patient_notes)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT encode(
    digest(
      jsonb_build_object(
        'patient_id', n.patient_id,
        'appointment_id', n.appointment_id,
        'patient_name', n.patient_name,
        'chief_complaint', n.chief_complaint,
        'notes', n.notes,
        'diagnosis', n.diagnosis,
        'treatment_plan', n.treatment_plan,
        'follow_up_date', n.follow_up_date,
        'transcript', n.transcript,
        'transcript_turns', n.transcript_turns,
        'sections', n.sections,
        'ai_draft', n.ai_draft,
        'template_name', n.template_name
      )::text,
      'sha256'
    ),
    'hex'
  );
$$;

REVOKE ALL ON FUNCTION public.patient_note_content_hash(public.patient_notes) FROM PUBLIC;

-- Existing approved rows are already part of the record. Stamp them as signed
-- so the immutability trigger applies to history, not only to new approvals.
UPDATE public.patient_notes n
   SET signed_at = COALESCE(n.signed_at, n.updated_at, n.created_at),
       signed_by = COALESCE(n.signed_by, n.physician_id),
       content_hash = COALESCE(n.content_hash, public.patient_note_content_hash(n))
 WHERE n.status = 'approved';

CREATE OR REPLACE FUNCTION public.enforce_patient_note_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_signed boolean;
  v_hash text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD.signed_at IS NOT NULL OR OLD.status = 'approved')
       AND NOT public.destructive_purge_allowed() THEN
      RAISE EXCEPTION 'signed notes cannot be deleted'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  v_hash := public.patient_note_content_hash(NEW);
  NEW.content_hash := v_hash;

  IF TG_OP = 'INSERT' THEN
    IF NEW.version IS NULL OR NEW.version < 1 THEN
      NEW.version := 1;
    END IF;
    IF NEW.status = 'approved' THEN
      NEW.signed_at := COALESCE(NEW.signed_at, now());
      NEW.signed_by := COALESCE(NEW.signed_by, auth.uid(), NEW.physician_id);
    END IF;
    RETURN NEW;
  END IF;

  -- Optimistic concurrency: the client must send the version it loaded.
  -- An UPDATE that omits version keeps OLD.version, which matches and bumps.
  -- An UPDATE that sends a stale number is a conflict.
  IF NEW.version IS DISTINCT FROM OLD.version THEN
    RAISE EXCEPTION 'note version conflict'
      USING ERRCODE = '40001';
  END IF;
  NEW.version := OLD.version + 1;

  v_signed := OLD.signed_at IS NOT NULL OR OLD.status = 'approved';

  IF v_signed THEN
    IF v_hash IS DISTINCT FROM public.patient_note_content_hash(OLD)
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.signed_at IS DISTINCT FROM OLD.signed_at
       OR NEW.signed_by IS DISTINCT FROM OLD.signed_by
       OR NEW.physician_id IS DISTINCT FROM OLD.physician_id
       OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
       OR NEW.appointment_id IS DISTINCT FROM OLD.appointment_id THEN
      RAISE EXCEPTION 'signed notes cannot be changed'
        USING ERRCODE = '42501';
    END IF;
    NEW.signed_at := OLD.signed_at;
    NEW.signed_by := OLD.signed_by;
    NEW.content_hash := OLD.content_hash;
    NEW.status := OLD.status;
    RETURN NEW;
  END IF;

  IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
    NEW.signed_at := now();
    NEW.signed_by := COALESCE(auth.uid(), NEW.physician_id);
    NEW.content_hash := v_hash;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_patient_note_integrity() FROM PUBLIC;

DROP TRIGGER IF EXISTS enforce_patient_note_integrity_on_write ON public.patient_notes;
CREATE TRIGGER enforce_patient_note_integrity_on_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.patient_notes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_patient_note_integrity();

CREATE TABLE IF NOT EXISTS public.note_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id uuid NOT NULL REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL,
  version integer NOT NULL,
  action text NOT NULL CHECK (action IN ('save', 'sign', 'addendum', 'cosign')),
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS note_revisions_note_id_created_at_idx
  ON public.note_revisions (note_id, created_at);

CREATE TABLE IF NOT EXISTS public.note_addenda (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id uuid NOT NULL REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL,
  body text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (length(btrim(body)) >= 1),
  CHECK (length(btrim(reason)) >= 3)
);

CREATE INDEX IF NOT EXISTS note_addenda_note_id_created_at_idx
  ON public.note_addenda (note_id, created_at);

CREATE TABLE IF NOT EXISTS public.note_cosignatures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id uuid NOT NULL REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL,
  attested_by uuid NOT NULL,
  signed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (note_id, physician_id)
);

GRANT SELECT, INSERT ON public.note_revisions TO authenticated;
GRANT SELECT, INSERT ON public.note_addenda TO authenticated;
GRANT SELECT, INSERT ON public.note_cosignatures TO authenticated;
GRANT ALL ON public.note_revisions TO service_role;
GRANT ALL ON public.note_addenda TO service_role;
GRANT ALL ON public.note_cosignatures TO service_role;

ALTER TABLE public.note_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.note_addenda ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.note_cosignatures ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view note revisions for their notes"
  ON public.note_revisions FOR SELECT TO authenticated
  USING (physician_id = auth.uid()
     OR EXISTS (SELECT 1 FROM public.patient_notes n
                 WHERE n.id = note_revisions.note_id AND n.physician_id = auth.uid()));
CREATE POLICY "Physicians can insert note revisions for their notes"
  ON public.note_revisions FOR INSERT TO authenticated
  WITH CHECK (physician_id = auth.uid());

CREATE POLICY "Physicians can view addenda for their notes"
  ON public.note_addenda FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.patient_notes n
                  WHERE n.id = note_addenda.note_id AND n.physician_id = auth.uid()));
CREATE POLICY "Physicians can insert addenda for their notes"
  ON public.note_addenda FOR INSERT TO authenticated
  WITH CHECK (
    physician_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.patient_notes n
                 WHERE n.id = note_addenda.note_id AND n.physician_id = auth.uid())
  );

CREATE POLICY "Physicians can view cosignatures for their notes"
  ON public.note_cosignatures FOR SELECT TO authenticated
  USING (
    physician_id = auth.uid()
    OR attested_by = auth.uid()
    OR EXISTS (SELECT 1 FROM public.patient_notes n
                WHERE n.id = note_cosignatures.note_id AND n.physician_id = auth.uid())
  );
CREATE POLICY "Physicians can insert cosignatures"
  ON public.note_cosignatures FOR INSERT TO authenticated
  WITH CHECK (attested_by = auth.uid());

DROP TRIGGER IF EXISTS audit_note_revisions_changes ON public.note_revisions;
CREATE TRIGGER audit_note_revisions_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.note_revisions
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();

DROP TRIGGER IF EXISTS audit_note_addenda_changes ON public.note_addenda;
CREATE TRIGGER audit_note_addenda_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.note_addenda
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();

CREATE OR REPLACE FUNCTION public.snapshot_patient_note_revision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_action text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_action := CASE WHEN NEW.status = 'approved' THEN 'sign' ELSE 'save' END;
    INSERT INTO public.note_revisions (note_id, physician_id, version, action, snapshot)
    VALUES (NEW.id, NEW.physician_id, NEW.version, v_action, to_jsonb(NEW));
    RETURN NEW;
  END IF;

  IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
    v_action := 'sign';
  ELSE
    v_action := 'save';
  END IF;
  INSERT INTO public.note_revisions (note_id, physician_id, version, action, snapshot)
  VALUES (NEW.id, NEW.physician_id, NEW.version, v_action, to_jsonb(NEW));
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.snapshot_patient_note_revision() FROM PUBLIC;

DROP TRIGGER IF EXISTS snapshot_patient_note_revision_on_write ON public.patient_notes;
CREATE TRIGGER snapshot_patient_note_revision_on_write
  AFTER INSERT OR UPDATE ON public.patient_notes
  FOR EACH ROW EXECUTE FUNCTION public.snapshot_patient_note_revision();

-- ---------------------------------------------------------------------------
-- Patients: archival, legal hold, retention. DELETE is refused.
-- ---------------------------------------------------------------------------

ALTER TABLE public.patients
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS archive_reason text,
  ADD COLUMN IF NOT EXISTS legal_hold boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS retention_until date;

CREATE INDEX IF NOT EXISTS patients_physician_archived_idx
  ON public.patients (physician_id, archived_at);

CREATE OR REPLACE FUNCTION public.enforce_patient_retention()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT public.destructive_purge_allowed() THEN
      RAISE EXCEPTION 'patients cannot be deleted; archive them'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.legal_hold AND NEW.archived_at IS NULL AND OLD.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'a patient on legal hold cannot be reactivated'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_patient_retention() FROM PUBLIC;

DROP TRIGGER IF EXISTS enforce_patient_retention_on_write ON public.patients;
CREATE TRIGGER enforce_patient_retention_on_write
  BEFORE UPDATE OR DELETE ON public.patients
  FOR EACH ROW EXECUTE FUNCTION public.enforce_patient_retention();

CREATE TABLE IF NOT EXISTS public.patient_merge_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  keep_id uuid NOT NULL,
  duplicate_id uuid NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT ON public.patient_merge_events TO authenticated;
GRANT ALL ON public.patient_merge_events TO service_role;
ALTER TABLE public.patient_merge_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Physicians can view their patient merge events"
  ON public.patient_merge_events FOR SELECT TO authenticated
  USING (physician_id = auth.uid());
CREATE POLICY "Physicians can insert their patient merge events"
  ON public.patient_merge_events FOR INSERT TO authenticated
  WITH CHECK (physician_id = auth.uid());

DROP TRIGGER IF EXISTS audit_patient_merge_events_changes ON public.patient_merge_events;
CREATE TRIGGER audit_patient_merge_events_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.patient_merge_events
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();

-- ---------------------------------------------------------------------------
-- Idempotency ledger for transactional commands.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.command_idempotency (
  physician_id uuid NOT NULL,
  command text NOT NULL,
  key text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (physician_id, command, key)
);

GRANT SELECT, INSERT ON public.command_idempotency TO authenticated;
GRANT ALL ON public.command_idempotency TO service_role;
ALTER TABLE public.command_idempotency ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Physicians can view their command receipts"
  ON public.command_idempotency FOR SELECT TO authenticated
  USING (physician_id = auth.uid());
CREATE POLICY "Physicians can insert their command receipts"
  ON public.command_idempotency FOR INSERT TO authenticated
  WITH CHECK (physician_id = auth.uid());

CREATE OR REPLACE FUNCTION public.prior_command(p_command text, p_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_result jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_key IS NULL OR btrim(p_key) = '' THEN
    RETURN NULL;
  END IF;
  SELECT result INTO v_result
    FROM public.command_idempotency
   WHERE physician_id = v_actor AND command = p_command AND key = p_key;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.remember_command(p_command text, p_key text, p_result jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_key IS NULL OR btrim(p_key) = '' THEN
    RETURN p_result;
  END IF;
  INSERT INTO public.command_idempotency (physician_id, command, key, result)
  VALUES (v_actor, p_command, p_key, p_result)
  ON CONFLICT (physician_id, command, key) DO NOTHING;
  RETURN p_result;
END;
$$;

REVOKE ALL ON FUNCTION public.prior_command(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.remember_command(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.prior_command(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remember_command(text, text, jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- Lab transport columns + interop message log.
-- ---------------------------------------------------------------------------

ALTER TABLE public.lab_orders
  ADD COLUMN IF NOT EXISTS transmitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS control_id text;

CREATE UNIQUE INDEX IF NOT EXISTS era_batches_physician_trace_uidx
  ON public.era_batches (physician_id, trace_number)
  WHERE trace_number IS NOT NULL AND btrim(trace_number) <> '';

CREATE TABLE IF NOT EXISTS public.interop_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  patient_id uuid REFERENCES public.patients(id),
  lab_order_id uuid REFERENCES public.lab_orders(id),
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  kind text NOT NULL CHECK (kind IN ('hl7_oru', 'hl7_orm')),
  control_id text NOT NULL,
  payload text NOT NULL,
  ack text,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sent', 'acked', 'failed', 'received')),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (physician_id, kind, control_id)
);

GRANT SELECT, INSERT, UPDATE ON public.interop_messages TO authenticated;
GRANT ALL ON public.interop_messages TO service_role;
ALTER TABLE public.interop_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Physicians can view their interop messages"
  ON public.interop_messages FOR SELECT TO authenticated
  USING (physician_id = auth.uid());
CREATE POLICY "Physicians can insert their interop messages"
  ON public.interop_messages FOR INSERT TO authenticated
  WITH CHECK (physician_id = auth.uid());
CREATE POLICY "Physicians can update their interop messages"
  ON public.interop_messages FOR UPDATE TO authenticated
  USING (physician_id = auth.uid())
  WITH CHECK (physician_id = auth.uid());

DROP TRIGGER IF EXISTS audit_interop_messages_changes ON public.interop_messages;
CREATE TRIGGER audit_interop_messages_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.interop_messages
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();

-- ---------------------------------------------------------------------------
-- Transactional commands. SECURITY INVOKER so RLS still applies.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.add_note_addendum(
  p_note_id uuid,
  p_body text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_note public.patient_notes;
  v_row public.note_addenda;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_body IS NULL OR length(btrim(p_body)) < 1 THEN
    RAISE EXCEPTION 'addendum body is required' USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a correction reason is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_note FROM public.patient_notes WHERE id = p_note_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'note not found' USING ERRCODE = '22023';
  END IF;
  IF v_note.signed_at IS NULL AND v_note.status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'only signed notes take addenda' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.note_addenda (note_id, physician_id, body, reason)
  VALUES (p_note_id, v_actor, btrim(p_body), btrim(p_reason))
  RETURNING * INTO v_row;

  INSERT INTO public.note_revisions (note_id, physician_id, version, action, snapshot)
  VALUES (
    p_note_id,
    v_actor,
    v_note.version,
    'addendum',
    jsonb_build_object('addendum_id', v_row.id, 'body', v_row.body, 'reason', v_row.reason)
  );

  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.cosign_note(p_note_id uuid, p_cosigner_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_note public.patient_notes;
  v_cosigner uuid;
  v_row public.note_cosignatures;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_note FROM public.patient_notes WHERE id = p_note_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'note not found' USING ERRCODE = '22023';
  END IF;
  IF v_note.signed_at IS NULL AND v_note.status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'only signed notes can be co-signed' USING ERRCODE = '22023';
  END IF;

  v_cosigner := COALESCE(p_cosigner_id, v_actor);
  IF v_cosigner = v_note.physician_id AND p_cosigner_id IS NULL THEN
    RAISE EXCEPTION 'the author cannot co-sign their own note'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.note_cosignatures (note_id, physician_id, attested_by)
  VALUES (p_note_id, v_cosigner, v_actor)
  ON CONFLICT (note_id, physician_id) DO NOTHING
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    SELECT * INTO v_row FROM public.note_cosignatures
     WHERE note_id = p_note_id AND physician_id = v_cosigner;
  ELSE
    INSERT INTO public.note_revisions (note_id, physician_id, version, action, snapshot)
    VALUES (
      p_note_id, v_actor, v_note.version, 'cosign',
      jsonb_build_object('cosigner_id', v_cosigner, 'attested_by', v_actor)
    );
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.archive_patients(
  p_ids uuid[],
  p_reason text,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_prior jsonb;
  v_held uuid[] := '{}';
  v_archived uuid[] := '{}';
  v_id uuid;
  v_hold boolean;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  v_prior := public.prior_command('archive_patients', p_idempotency_key);
  IF v_prior IS NOT NULL THEN
    RETURN v_prior;
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'an archive reason is required' USING ERRCODE = '22023';
  END IF;

  FOREACH v_id IN ARRAY p_ids LOOP
    SELECT legal_hold INTO v_hold
      FROM public.patients
     WHERE id = v_id AND physician_id = v_actor;
    IF NOT FOUND THEN
      CONTINUE;
    END IF;
    IF v_hold THEN
      v_held := array_append(v_held, v_id);
      CONTINUE;
    END IF;
    UPDATE public.patients
       SET archived_at = now(),
           archived_by = v_actor,
           archive_reason = btrim(p_reason)
     WHERE id = v_id AND physician_id = v_actor AND archived_at IS NULL;
    v_archived := array_append(v_archived, v_id);
  END LOOP;

  RETURN public.remember_command(
    'archive_patients',
    p_idempotency_key,
    jsonb_build_object('archived', v_archived, 'legal_hold', v_held)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reactivate_patient(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_row public.patients;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  UPDATE public.patients
     SET archived_at = NULL,
         archived_by = NULL,
         archive_reason = NULL
   WHERE id = p_id AND physician_id = v_actor
  RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'patient not found' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('id', v_row.id, 'archived_at', v_row.archived_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.set_patient_legal_hold(
  p_id uuid,
  p_held boolean,
  p_retention_until date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_row public.patients;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  UPDATE public.patients
     SET legal_hold = COALESCE(p_held, false),
         retention_until = p_retention_until
   WHERE id = p_id AND physician_id = v_actor
  RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'patient not found' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'id', v_row.id,
    'legal_hold', v_row.legal_hold,
    'retention_until', v_row.retention_until
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.merge_patients(
  p_keep uuid,
  p_duplicate uuid,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_prior jsonb;
  v_keep public.patients;
  v_dup public.patients;
  r record;
  v_moved int := 0;
  v_this int := 0;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_keep = p_duplicate THEN
    RAISE EXCEPTION 'cannot merge a patient into themselves' USING ERRCODE = '22023';
  END IF;

  v_prior := public.prior_command('merge_patients', p_idempotency_key);
  IF v_prior IS NOT NULL THEN
    RETURN v_prior;
  END IF;

  SELECT * INTO v_keep FROM public.patients WHERE id = p_keep AND physician_id = v_actor;
  SELECT * INTO v_dup FROM public.patients WHERE id = p_duplicate AND physician_id = v_actor;
  IF v_keep.id IS NULL OR v_dup.id IS NULL THEN
    RAISE EXCEPTION 'both patients must belong to you' USING ERRCODE = '42501';
  END IF;
  IF v_keep.legal_hold OR v_dup.legal_hold THEN
    RAISE EXCEPTION 'a patient on legal hold cannot be merged' USING ERRCODE = '42501';
  END IF;
  IF v_dup.archived_at IS NOT NULL
     AND v_dup.archive_reason IS NOT NULL
     AND v_dup.archive_reason LIKE 'merged into ' || p_keep::text || '%' THEN
    RETURN public.remember_command(
      'merge_patients', p_idempotency_key,
      jsonb_build_object('keep', p_keep, 'duplicate', p_duplicate, 'already_merged', true)
    );
  END IF;

  FOR r IN
    SELECT n.nspname AS nsp, c.relname AS tbl, a.attname AS col
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
     WHERE con.contype = 'f'
       AND con.confrelid = 'public.patients'::regclass
       AND n.nspname = 'public'
       AND array_length(con.conkey, 1) = 1
       AND c.relname <> 'patients'
  LOOP
    BEGIN
      EXECUTE format(
        'UPDATE %I.%I SET %I = $1 WHERE %I = $2',
        r.nsp, r.tbl, r.col, r.col
      ) USING p_keep, p_duplicate;
      GET DIAGNOSTICS v_this = ROW_COUNT;
      v_moved := v_moved + v_this;
    EXCEPTION WHEN unique_violation THEN
      NULL;
    END;
  END LOOP;

  UPDATE public.patients SET
    allergies = ARRAY(SELECT DISTINCT unnest(COALESCE(v_keep.allergies, '{}') || COALESCE(v_dup.allergies, '{}'))),
    medical_history = ARRAY(SELECT DISTINCT unnest(COALESCE(v_keep.medical_history, '{}') || COALESCE(v_dup.medical_history, '{}'))),
    current_medications = ARRAY(SELECT DISTINCT unnest(COALESCE(v_keep.current_medications, '{}') || COALESCE(v_dup.current_medications, '{}')))
  WHERE id = p_keep;

  UPDATE public.patients
     SET archived_at = now(),
         archived_by = v_actor,
         archive_reason = 'merged into ' || p_keep::text
   WHERE id = p_duplicate;

  INSERT INTO public.patient_merge_events (physician_id, keep_id, duplicate_id, details)
  VALUES (
    v_actor, p_keep, p_duplicate,
    jsonb_build_object('moved_attempts', v_moved)
  );

  RETURN public.remember_command(
    'merge_patients',
    p_idempotency_key,
    jsonb_build_object('keep', p_keep, 'duplicate', p_duplicate, 'archived', true)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.post_era_batch(
  p_payload jsonb,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_prior jsonb;
  v_key text;
  v_batch_id uuid;
  v_posting jsonb;
  v_posted int := 0;
  v_bills int := 0;
  v_claim uuid;
  v_patient uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  v_key := COALESCE(NULLIF(btrim(COALESCE(p_idempotency_key, '')), ''), p_payload->>'trace_number');
  v_prior := public.prior_command('post_era_batch', v_key);
  IF v_prior IS NOT NULL THEN
    RETURN v_prior;
  END IF;

  BEGIN
    INSERT INTO public.era_batches (
      physician_id, file_name, payer_name, trace_number, payment_date,
      payment_amount, claims_total, claims_matched, claims_posted, raw_summary
    ) VALUES (
      v_actor,
      p_payload->>'file_name',
      p_payload->>'payer_name',
      p_payload->>'trace_number',
      NULLIF(p_payload->>'payment_date', '')::date,
      COALESCE((p_payload->>'payment_amount')::numeric, 0),
      COALESCE((p_payload->>'claims_total')::int, 0),
      COALESCE((p_payload->>'claims_matched')::int, 0),
      0,
      p_payload->'raw_summary'
    )
    RETURNING id INTO v_batch_id;
  EXCEPTION WHEN unique_violation THEN
    SELECT id INTO v_batch_id
      FROM public.era_batches
     WHERE physician_id = v_actor
       AND trace_number = p_payload->>'trace_number';
    RETURN public.remember_command(
      'post_era_batch',
      v_key,
      jsonb_build_object('batch_id', v_batch_id, 'posted', 0, 'patient_bills', 0, 'idempotent', true)
    );
  END;

  FOR v_posting IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'postings', '[]'::jsonb))
  LOOP
    v_claim := (v_posting->>'claim_id')::uuid;
    v_patient := NULLIF(v_posting->>'patient_id', '')::uuid;

    INSERT INTO public.claim_payments (
      claim_id, physician_id, amount, payment_type, payment_date, check_number, notes
    ) VALUES (
      v_claim,
      v_actor,
      COALESCE((v_posting->>'paid_amount')::numeric, 0),
      COALESCE(NULLIF(v_posting->>'payment_type', ''), 'insurance'),
      COALESCE(NULLIF(p_payload->>'payment_date', '')::date, CURRENT_DATE),
      p_payload->>'trace_number',
      COALESCE(v_posting->>'notes', 'ERA import')
    );

    UPDATE public.claims SET
      status = COALESCE(v_posting->>'status', status),
      total_paid = COALESCE((v_posting->>'paid_amount')::numeric, total_paid),
      patient_responsibility = COALESCE((v_posting->>'patient_responsibility')::numeric, patient_responsibility),
      era_data = v_posting->'era_data',
      denial_reason = v_posting->>'denial_reason',
      denial_code = v_posting->>'denial_code',
      suggested_action = v_posting->>'suggested_action'
    WHERE id = v_claim AND physician_id = v_actor;

    IF v_patient IS NOT NULL AND COALESCE((v_posting->>'patient_responsibility')::numeric, 0) > 0 THEN
      INSERT INTO public.patient_payments (
        patient_id, claim_id, amount, payment_method, status, notes
      ) VALUES (
        v_patient,
        v_claim,
        (v_posting->>'patient_responsibility')::numeric,
        'insurance',
        'pending',
        COALESCE(v_posting->>'bill_notes', 'Patient responsibility from ERA')
      );
      v_bills := v_bills + 1;
    END IF;

    v_posted := v_posted + 1;
  END LOOP;

  UPDATE public.era_batches SET claims_posted = v_posted WHERE id = v_batch_id;

  RETURN public.remember_command(
    'post_era_batch',
    v_key,
    jsonb_build_object(
      'batch_id', v_batch_id,
      'posted', v_posted,
      'patient_bills', v_bills,
      'idempotent', false
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_prescription_with_override(
  p_prescription jsonb,
  p_allergy_alert jsonb DEFAULT NULL,
  p_fires jsonb DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_prior jsonb;
  v_rx public.prescriptions;
  v_fire jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  v_prior := public.prior_command('create_prescription_with_override', p_idempotency_key);
  IF v_prior IS NOT NULL THEN
    RETURN v_prior;
  END IF;

  INSERT INTO public.prescriptions (
    physician_id, patient_id, patient_name, medication_name, dosage, frequency,
    duration, quantity, refills, instructions, warnings
  ) VALUES (
    v_actor,
    NULLIF(p_prescription->>'patient_id', '')::uuid,
    p_prescription->>'patient_name',
    p_prescription->>'medication_name',
    p_prescription->>'dosage',
    p_prescription->>'frequency',
    NULLIF(p_prescription->>'duration', ''),
    NULLIF(p_prescription->>'quantity', '')::int,
    COALESCE(NULLIF(p_prescription->>'refills', '')::int, 0),
    NULLIF(p_prescription->>'instructions', ''),
    CASE
      WHEN jsonb_typeof(p_prescription->'warnings') = 'array'
        THEN ARRAY(SELECT jsonb_array_elements_text(p_prescription->'warnings'))
      ELSE '{}'::text[]
    END
  )
  RETURNING * INTO v_rx;

  IF p_allergy_alert IS NOT NULL AND p_allergy_alert <> 'null'::jsonb THEN
    INSERT INTO public.clinical_alerts (
      physician_id, patient_id, patient_name, alert_type, severity, title, description
    ) VALUES (
      v_actor,
      v_rx.patient_id,
      v_rx.patient_name,
      COALESCE(p_allergy_alert->>'alert_type', 'drug-allergy'),
      COALESCE(p_allergy_alert->>'severity', 'critical'),
      COALESCE(p_allergy_alert->>'title', 'Drug-Allergy Interaction Acknowledged'),
      COALESCE(p_allergy_alert->>'description', 'Prescribed despite allergy. Physician acknowledged risk.')
    );
  END IF;

  IF p_fires IS NOT NULL AND jsonb_typeof(p_fires) = 'array' THEN
    FOR v_fire IN SELECT * FROM jsonb_array_elements(p_fires)
    LOOP
      INSERT INTO public.cds_rule_fires (
        physician_id, patient_id, rule_id, rule_title, severity, status,
        dismissed_reason, dismissed_by, dismissed_at
      ) VALUES (
        v_actor,
        v_rx.patient_id,
        v_fire->>'rule_id',
        v_fire->>'rule_title',
        v_fire->>'severity',
        COALESCE(v_fire->>'status', 'fired'),
        NULLIF(v_fire->>'dismissed_reason', ''),
        NULLIF(v_fire->>'dismissed_by', '')::uuid,
        NULLIF(v_fire->>'dismissed_at', '')::timestamptz
      );
    END LOOP;
  END IF;

  RETURN public.remember_command(
    'create_prescription_with_override',
    p_idempotency_key,
    jsonb_build_object('prescription_id', v_rx.id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_intake(
  p_form_id uuid,
  p_patient_id uuid,
  p_responses jsonb,
  p_appointment_id uuid DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_prior jsonb;
  v_row public.intake_responses;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  v_prior := public.prior_command('submit_intake', p_idempotency_key);
  IF v_prior IS NOT NULL THEN
    RETURN v_prior;
  END IF;

  SELECT * INTO v_row
    FROM public.intake_responses
   WHERE form_id = p_form_id AND patient_id = p_patient_id
   ORDER BY created_at DESC
   LIMIT 1;

  IF FOUND THEN
    UPDATE public.intake_responses
       SET responses = COALESCE(p_responses, '{}'::jsonb),
           submitted_at = now(),
           appointment_id = COALESCE(p_appointment_id, appointment_id)
     WHERE id = v_row.id
    RETURNING * INTO v_row;
  ELSE
    INSERT INTO public.intake_responses (
      form_id, patient_id, responses, submitted_at, appointment_id
    ) VALUES (
      p_form_id, p_patient_id, COALESCE(p_responses, '{}'::jsonb), now(), p_appointment_id
    )
    RETURNING * INTO v_row;
  END IF;

  RETURN public.remember_command(
    'submit_intake',
    p_idempotency_key,
    jsonb_build_object('id', v_row.id, 'submitted_at', v_row.submitted_at)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.acknowledge_referral_report(
  p_referral_id uuid,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_prior jsonb;
  v_row public.referrals;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  v_prior := public.prior_command('acknowledge_referral_report', p_idempotency_key);
  IF v_prior IS NOT NULL THEN
    RETURN v_prior;
  END IF;

  SELECT * INTO v_row FROM public.referrals WHERE id = p_referral_id AND physician_id = v_actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'referral not found' USING ERRCODE = '22023';
  END IF;
  IF v_row.report_received_at IS NULL THEN
    RAISE EXCEPTION 'no report has been received for this referral' USING ERRCODE = '22023';
  END IF;
  IF v_row.acknowledged_at IS NOT NULL THEN
    RETURN public.remember_command(
      'acknowledge_referral_report',
      p_idempotency_key,
      jsonb_build_object('id', v_row.id, 'acknowledged_at', v_row.acknowledged_at, 'already', true)
    );
  END IF;

  UPDATE public.referrals
     SET acknowledged_at = now(),
         status = CASE WHEN status = 'cancelled' THEN status ELSE 'completed' END
   WHERE id = p_referral_id
  RETURNING * INTO v_row;

  RETURN public.remember_command(
    'acknowledge_referral_report',
    p_idempotency_key,
    jsonb_build_object('id', v_row.id, 'acknowledged_at', v_row.acknowledged_at, 'status', v_row.status)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.add_note_addendum(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cosign_note(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.archive_patients(uuid[], text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reactivate_patient(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_patient_legal_hold(uuid, boolean, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.merge_patients(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.post_era_batch(jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_prescription_with_override(jsonb, jsonb, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_intake(uuid, uuid, jsonb, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.acknowledge_referral_report(uuid, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.add_note_addendum(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cosign_note(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.archive_patients(uuid[], text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reactivate_patient(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_patient_legal_hold(uuid, boolean, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.merge_patients(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.post_era_batch(jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_prescription_with_override(jsonb, jsonb, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_intake(uuid, uuid, jsonb, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.acknowledge_referral_report(uuid, text) TO authenticated;
