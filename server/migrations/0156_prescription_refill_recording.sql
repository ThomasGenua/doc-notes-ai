-- A recorded refill is the clinician's chart entry that a refill was given
-- from an issued prescription. It is not a dispense, a claim or a renewal.
-- The issued order (medication, dose, frequency, refills written, status) is
-- never edited here. public.prescriptions still has no physician UPDATE
-- policy (only the pre-existing chart-coverage grantee policy): a physician's
-- own recorded-refill write path is private.record_refill below.

ALTER TABLE public.prescriptions
  ADD CONSTRAINT prescriptions_refills_remaining_nonnegative CHECK (refills_remaining >= 0);

CREATE TABLE private.prescription_refill_history (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  prescription_id uuid NOT NULL REFERENCES public.prescriptions(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL,
  recorded_by uuid,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  old_remaining integer NOT NULL CHECK (old_remaining > 0),
  new_remaining integer NOT NULL CHECK (new_remaining >= 0)
);
CREATE INDEX refill_history_rx ON private.prescription_refill_history(prescription_id, seq DESC);
ALTER TABLE private.prescription_refill_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.prescription_refill_history FROM PUBLIC,anon,authenticated;
GRANT SELECT ON private.prescription_refill_history TO authenticated;
CREATE POLICY owned_refill_history ON private.prescription_refill_history FOR SELECT TO authenticated
USING (physician_id=auth.uid() AND EXISTS (
  SELECT 1 FROM public.prescriptions r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id
  WHERE r.id=prescription_id AND r.patient_id=prescription_refill_history.patient_id AND r.physician_id=auth.uid()
));

-- One narrow writer: decrement the effective remaining count by one and stamp
-- the refill date, appending history. It refuses a stale or non-owned view.
CREATE FUNCTION private.record_refill(rx uuid, chart uuid, expected_event uuid, expected_remaining integer)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.prescriptions%ROWTYPE; h private.prescription_refill_history%ROWTYPE; before integer;
BEGIN
  IF auth.uid() IS NULL OR expected_remaining IS NULL OR expected_remaining < 0 THEN RETURN false; END IF;
  SELECT rxrow.* INTO r FROM public.prescriptions rxrow JOIN public.patients p ON p.id=rxrow.patient_id
    WHERE rxrow.id=rx AND rxrow.patient_id=chart AND rxrow.physician_id=auth.uid()
      AND p.physician_id=auth.uid() AND p.archived_at IS NULL AND rxrow.status='active'
    FOR UPDATE OF rxrow FOR SHARE OF p;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO h FROM private.prescription_refill_history
    WHERE prescription_id=rx AND patient_id=chart AND physician_id=auth.uid() ORDER BY seq DESC LIMIT 1;
  before := CASE WHEN h.id IS NULL
                 THEN CASE WHEN r.last_refill_date IS NULL THEN COALESCE(r.refills,0) ELSE COALESCE(r.refills_remaining,0) END
                 ELSE h.new_remaining END;
  IF h.id IS DISTINCT FROM expected_event OR before <> expected_remaining OR before <= 0 THEN RETURN false; END IF;
  UPDATE public.prescriptions SET refills_remaining=before-1, last_refill_date=now() WHERE id=rx;
  INSERT INTO private.prescription_refill_history
    (prescription_id,patient_id,physician_id,recorded_by,old_remaining,new_remaining)
    VALUES (rx,chart,auth.uid(),auth.uid(),before,before-1);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION private.record_refill(uuid,uuid,uuid,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.record_refill(uuid,uuid,uuid,integer) TO authenticated;
