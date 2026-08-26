-- EMR handoff ledger.
--
-- Approving a note completes the visit. That is not proof the note reached
-- the clinic's certified EMR, which remains the system of record during the
-- pilot. This table tracks the handoff:
--
--   approved → export_attempted → export_confirmed
--
-- Destination, method, clinician, timestamp, document hash, failure and retry
-- live on the row and on an append-only event log. There is no live EMR
-- interface here; a confirmed row is a clinician attestation that the signed
-- document is in the EMR, not a message from that EMR.

CREATE TABLE IF NOT EXISTS public.emr_handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id uuid NOT NULL REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id),
  appointment_id uuid,
  patient_id uuid REFERENCES public.patients(id),
  status text NOT NULL CHECK (status IN ('approved', 'export_attempted', 'export_confirmed')),
  destination text NOT NULL DEFAULT 'clinic EMR',
  method text CHECK (method IS NULL OR method IN (
    'download', 'print', 'clipboard', 'manual', 'interface'
  )),
  document_hash text,
  attempted_at timestamptz,
  attempted_by uuid REFERENCES public.users(id),
  confirmed_at timestamptz,
  confirmed_by uuid REFERENCES public.users(id),
  failure_code text CHECK (failure_code IS NULL OR failure_code IN (
    'network', 'rejected', 'mismatch', 'timeout', 'other'
  )),
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (note_id)
);

COMMENT ON TABLE public.emr_handoffs IS
  'Whether an approved note has been handed off to the clinic EMR. The EMR remains the system of record; this is not a certified interface.';

CREATE TABLE IF NOT EXISTS public.emr_handoff_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handoff_id uuid NOT NULL REFERENCES public.emr_handoffs(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id),
  status text NOT NULL CHECK (status IN (
    'approved', 'export_attempted', 'export_confirmed', 'export_failed'
  )),
  destination text,
  method text,
  document_hash text,
  failure_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.emr_handoff_events IS
  'Append-only history of EMR handoff attempts. UPDATE and DELETE are refused.';

ALTER TABLE public.emr_handoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emr_handoff_events ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON public.emr_handoffs TO authenticated;
GRANT SELECT, INSERT ON public.emr_handoff_events TO authenticated;
GRANT ALL ON public.emr_handoffs TO service_role;
GRANT ALL ON public.emr_handoff_events TO service_role;

DROP POLICY IF EXISTS "Physicians can view their own EMR handoffs" ON public.emr_handoffs;
CREATE POLICY "Physicians can view their own EMR handoffs"
  ON public.emr_handoffs FOR SELECT
  TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can create their own EMR handoffs" ON public.emr_handoffs;
CREATE POLICY "Physicians can create their own EMR handoffs"
  ON public.emr_handoffs FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can update their own EMR handoffs" ON public.emr_handoffs;
CREATE POLICY "Physicians can update their own EMR handoffs"
  ON public.emr_handoffs FOR UPDATE
  TO authenticated
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can view their own EMR handoff events" ON public.emr_handoff_events;
CREATE POLICY "Physicians can view their own EMR handoff events"
  ON public.emr_handoff_events FOR SELECT
  TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can record their own EMR handoff events" ON public.emr_handoff_events;
CREATE POLICY "Physicians can record their own EMR handoff events"
  ON public.emr_handoff_events FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = physician_id);

CREATE INDEX IF NOT EXISTS idx_emr_handoffs_physician
  ON public.emr_handoffs (physician_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_emr_handoff_events_handoff
  ON public.emr_handoff_events (handoff_id, created_at);

DROP TRIGGER IF EXISTS audit_emr_handoffs_changes ON public.emr_handoffs;
CREATE TRIGGER audit_emr_handoffs_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.emr_handoffs
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();

DROP TRIGGER IF EXISTS audit_emr_handoff_events_changes ON public.emr_handoff_events;
CREATE TRIGGER audit_emr_handoff_events_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.emr_handoff_events
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();

-- ---------------------------------------------------------------------------
-- Open a ledger row when a note is signed. Approval is not an export.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.ensure_emr_handoff()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF NEW.signed_at IS NULL AND NEW.status IS DISTINCT FROM 'approved' THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.emr_handoffs (
    note_id, physician_id, appointment_id, patient_id, status, document_hash
  )
  VALUES (
    NEW.id,
    NEW.physician_id,
    NEW.appointment_id,
    NEW.patient_id,
    'approved',
    NEW.content_hash
  )
  ON CONFLICT (note_id) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NOT NULL THEN
    INSERT INTO public.emr_handoff_events (handoff_id, physician_id, status, document_hash)
    VALUES (v_id, NEW.physician_id, 'approved', NEW.content_hash);
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_emr_handoff() FROM PUBLIC;

DROP TRIGGER IF EXISTS ensure_emr_handoff_on_sign ON public.patient_notes;
CREATE TRIGGER ensure_emr_handoff_on_sign
  AFTER INSERT OR UPDATE OF signed_at, status ON public.patient_notes
  FOR EACH ROW EXECUTE FUNCTION public.ensure_emr_handoff();

INSERT INTO public.emr_handoffs (
  note_id, physician_id, appointment_id, patient_id, status, document_hash
)
SELECT n.id, n.physician_id, n.appointment_id, n.patient_id, 'approved', n.content_hash
  FROM public.patient_notes n
 WHERE n.signed_at IS NOT NULL OR n.status = 'approved'
ON CONFLICT (note_id) DO NOTHING;

INSERT INTO public.emr_handoff_events (handoff_id, physician_id, status, document_hash)
SELECT h.id, h.physician_id, 'approved', h.document_hash
  FROM public.emr_handoffs h
 WHERE NOT EXISTS (
   SELECT 1 FROM public.emr_handoff_events e WHERE e.handoff_id = h.id
 );

-- ---------------------------------------------------------------------------
-- Clinician-attested export attempt and confirmation. Not an EMR API.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.record_emr_export_attempt(
  p_note_id uuid,
  p_destination text,
  p_method text,
  p_document_hash text DEFAULT NULL,
  p_failure_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_note public.patient_notes;
  v_row public.emr_handoffs;
  v_hash text;
  v_event text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('download', 'print', 'clipboard', 'manual', 'interface') THEN
    RAISE EXCEPTION 'export method is required' USING ERRCODE = '22023';
  END IF;
  IF p_destination IS NULL OR length(btrim(p_destination)) < 2 THEN
    RAISE EXCEPTION 'export destination is required' USING ERRCODE = '22023';
  END IF;
  IF p_failure_code IS NOT NULL AND p_failure_code NOT IN ('network', 'rejected', 'mismatch', 'timeout', 'other') THEN
    RAISE EXCEPTION 'unknown failure code' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_note FROM public.patient_notes WHERE id = p_note_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'note not found' USING ERRCODE = '22023';
  END IF;
  IF v_note.physician_id IS DISTINCT FROM v_actor THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;
  IF v_note.signed_at IS NULL AND v_note.status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'only approved notes can be handed off' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.emr_handoffs (
    note_id, physician_id, appointment_id, patient_id, status, document_hash
  )
  VALUES (
    v_note.id, v_actor, v_note.appointment_id, v_note.patient_id, 'approved', v_note.content_hash
  )
  ON CONFLICT (note_id) DO NOTHING;

  SELECT * INTO v_row FROM public.emr_handoffs WHERE note_id = p_note_id FOR UPDATE;
  IF v_row.status = 'export_confirmed' THEN
    RAISE EXCEPTION 'this note is already confirmed in the clinic EMR' USING ERRCODE = '22023';
  END IF;

  v_hash := COALESCE(nullif(btrim(COALESCE(p_document_hash, '')), ''), v_note.content_hash, v_row.document_hash);
  v_event := CASE WHEN p_failure_code IS NULL THEN 'export_attempted' ELSE 'export_failed' END;

  UPDATE public.emr_handoffs
     SET status = 'export_attempted',
         destination = btrim(p_destination),
         method = p_method,
         document_hash = v_hash,
         attempted_at = now(),
         attempted_by = v_actor,
         failure_code = p_failure_code,
         retry_count = CASE
           WHEN v_row.status = 'export_attempted' THEN v_row.retry_count + 1
           ELSE v_row.retry_count
         END,
         updated_at = now()
   WHERE id = v_row.id
   RETURNING * INTO v_row;

  INSERT INTO public.emr_handoff_events (
    handoff_id, physician_id, status, destination, method, document_hash, failure_code
  )
  VALUES (
    v_row.id, v_actor, v_event, v_row.destination, v_row.method, v_hash, p_failure_code
  );

  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_emr_export(
  p_note_id uuid,
  p_destination text DEFAULT NULL,
  p_method text DEFAULT NULL,
  p_document_hash text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_row public.emr_handoffs;
  v_hash text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_row FROM public.emr_handoffs WHERE note_id = p_note_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'approve the note before confirming an EMR handoff' USING ERRCODE = '22023';
  END IF;
  IF v_row.physician_id IS DISTINCT FROM v_actor THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;
  IF v_row.status = 'export_confirmed' THEN
    RETURN to_jsonb(v_row);
  END IF;
  IF v_row.status IS DISTINCT FROM 'export_attempted' THEN
    RAISE EXCEPTION 'record an export attempt before confirming the EMR received it'
      USING ERRCODE = '22023';
  END IF;

  v_hash := COALESCE(nullif(btrim(COALESCE(p_document_hash, '')), ''), v_row.document_hash);

  UPDATE public.emr_handoffs
     SET status = 'export_confirmed',
         destination = COALESCE(nullif(btrim(COALESCE(p_destination, '')), ''), destination),
         method = COALESCE(p_method, method),
         document_hash = v_hash,
         confirmed_at = now(),
         confirmed_by = v_actor,
         failure_code = NULL,
         updated_at = now()
   WHERE id = v_row.id
   RETURNING * INTO v_row;

  INSERT INTO public.emr_handoff_events (
    handoff_id, physician_id, status, destination, method, document_hash
  )
  VALUES (
    v_row.id, v_actor, 'export_confirmed', v_row.destination, v_row.method, v_hash
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.record_emr_export_attempt(uuid, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.confirm_emr_export(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_emr_export_attempt(uuid, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_emr_export(uuid, text, text, text) TO authenticated;
