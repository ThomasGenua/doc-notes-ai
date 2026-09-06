-- An amended note can be filed again. Nothing else can.
--
-- THE GAP THIS CLOSES
--
-- Signing is irreversible, so the product routes every correction after
-- signature into an addendum. The EMR handoff ledger then refused any further
-- export attempt once the handoff was confirmed:
--
--   IF v_row.status = 'export_confirmed' THEN
--     RAISE EXCEPTION 'this note is already confirmed in the clinic EMR';
--
-- That check is right about the thing it was written for. A confirmed handoff
-- is a statement that this note reached the certified system of record, and
-- letting it be re-opened at will would make the ledger a claim about nothing.
--
-- It is wrong about one case, and it is the case the addendum feature exists
-- for. A clinician who files a note and then corrects it has a chart entry the
-- EMR does not have, no way to record having re-filed it, and a screen that
-- reads "Filed in clinic EMR" — which is now true only of a copy that predates
-- the correction. The most consequential documentation in the product becomes
-- invisible at exactly the point it matters most.
--
-- WHY THE CHECK IS NARROWED RATHER THAN REMOVED
--
-- The re-open is allowed only when the note carries an addendum written AFTER
-- the confirmation being re-opened. That is checkable in SQL against stored
-- rows, so it cannot be asserted by a client: a caller who simply wants to
-- re-file a confirmed note still gets the refusal, and the refusal now says
-- what would make it legitimate.
--
-- `confirmed_at` and `confirmed_by` are cleared when a re-open happens, because
-- leaving them would have the row simultaneously claim to be confirmed and
-- awaiting confirmation. Nothing is lost: emr_handoff_events is append-only and
-- still holds every previous confirmation, with its destination, method and
-- document hash.
--
-- No new event status. A re-file is an ordinary attempt followed by an ordinary
-- confirmation, and inventing a status for it would make the four-value history
-- harder to read for no extra fact.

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
  v_amended boolean;
  v_reopened boolean := false;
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
    -- Strictly after the confirmation. An addendum written before it was
    -- already in the document that was filed, so it is not a reason to file
    -- again.
    SELECT EXISTS (
      SELECT 1 FROM public.note_addenda a
       WHERE a.note_id = p_note_id
         AND v_row.confirmed_at IS NOT NULL
         AND a.created_at > v_row.confirmed_at
    ) INTO v_amended;

    IF NOT v_amended THEN
      RAISE EXCEPTION
        'this note is already confirmed in the clinic EMR; add an addendum if it needs to be filed again'
        USING ERRCODE = '22023';
    END IF;

    v_reopened := true;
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
         -- Cleared only on a re-open, so an ordinary retry of an unconfirmed
         -- handoff is untouched by this change.
         confirmed_at = CASE WHEN v_reopened THEN NULL ELSE v_row.confirmed_at END,
         confirmed_by = CASE WHEN v_reopened THEN NULL ELSE v_row.confirmed_by END,
         retry_count = CASE
           WHEN v_row.status = 'export_attempted' THEN v_row.retry_count + 1
           -- A re-file is a new cycle rather than a retry of the old one: the
           -- previous attempt succeeded, and counting it as a failure to land
           -- would misdescribe both.
           WHEN v_reopened THEN 0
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

REVOKE ALL ON FUNCTION public.record_emr_export_attempt(uuid, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_emr_export_attempt(uuid, text, text, text, text) TO authenticated;

COMMENT ON FUNCTION public.record_emr_export_attempt(uuid, text, text, text, text) IS
  'Records an EMR export attempt. Refuses a confirmed handoff unless the note carries an addendum written after that confirmation, in which case the handoff re-opens for re-filing and the previous confirmation remains in emr_handoff_events.';

-- Supports the amended-since-confirmation lookup above, and the client''s own
-- "is the filed copy current" question, which reads the same two columns.
CREATE INDEX IF NOT EXISTS note_addenda_note_id_created_at_desc_idx
  ON public.note_addenda (note_id, created_at DESC);
