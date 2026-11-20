-- This ledger belongs to the chart, not the printable prescription. There is
-- deliberately no backfill, UPDATE policy on prescriptions, or /data table.
CREATE TABLE private.prescription_regimen_history (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  prescription_id uuid NOT NULL REFERENCES public.prescriptions(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL,
  recorded_by uuid,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  origin text NOT NULL CHECK (origin IN ('initial-record','chart-entry','prescription-edit')),
  old_name text NOT NULL, new_name text NOT NULL,
  old_dose text, new_dose text, old_frequency text, new_frequency text
);
CREATE INDEX regimen_history_chart ON private.prescription_regimen_history(patient_id,physician_id,recorded_at DESC,seq DESC);
CREATE INDEX regimen_history_rx ON private.prescription_regimen_history(prescription_id,seq DESC);
ALTER TABLE private.prescription_regimen_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.prescription_regimen_history FROM PUBLIC,anon,authenticated;
GRANT SELECT ON private.prescription_regimen_history TO authenticated;
CREATE POLICY owned_regimen_history ON private.prescription_regimen_history FOR SELECT TO authenticated
USING (physician_id=auth.uid() AND EXISTS (
  SELECT 1 FROM public.prescriptions r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id
  WHERE r.id=prescription_id AND r.patient_id=prescription_regimen_history.patient_id AND r.physician_id=auth.uid()
));

CREATE FUNCTION private.track_prescription_regimen() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.patient_id IS NOT NULL THEN
      INSERT INTO private.prescription_regimen_history
        (prescription_id,patient_id,physician_id,recorded_by,origin,old_name,new_name,new_dose,new_frequency)
      VALUES (NEW.id,NEW.patient_id,NEW.physician_id,auth.uid(),'initial-record',NEW.medication_name,NEW.medication_name,NEW.dosage,NEW.frequency);
    END IF;
    RETURN NEW;
  END IF;
  -- A chart move is not evidence of a change to the new patient's regimen.
  IF ROW(OLD.patient_id,OLD.physician_id) IS DISTINCT FROM ROW(NEW.patient_id,NEW.physician_id)
     OR NEW.patient_id IS NULL THEN RETURN NEW; END IF;
  INSERT INTO private.prescription_regimen_history
    (prescription_id,patient_id,physician_id,recorded_by,origin,old_name,new_name,old_dose,new_dose,old_frequency,new_frequency)
  VALUES (NEW.id,NEW.patient_id,NEW.physician_id,auth.uid(),'prescription-edit',
    OLD.medication_name,NEW.medication_name,OLD.dosage,NEW.dosage,OLD.frequency,NEW.frequency);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.track_prescription_regimen() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER prescription_regimen_baseline AFTER INSERT ON public.prescriptions FOR EACH ROW EXECUTE FUNCTION private.track_prescription_regimen();
CREATE TRIGGER prescription_regimen_changed AFTER UPDATE ON public.prescriptions FOR EACH ROW
WHEN (ROW(OLD.medication_name,OLD.dosage,OLD.frequency) IS DISTINCT FROM ROW(NEW.medication_name,NEW.dosage,NEW.frequency))
EXECUTE FUNCTION private.track_prescription_regimen();

-- The only clinician write path is an append. Serialize with concurrent
-- prescription edits, compare exactly what was reviewed, and never write the order.
CREATE FUNCTION private.record_regimen_change(rx uuid, chart uuid, expected_event uuid, expected_name text,
  expected_dose text, expected_frequency text, dose text, freq text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.prescriptions%ROWTYPE; h private.prescription_regimen_history%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR dose IS NULL OR freq IS NULL OR length(trim(dose)) NOT BETWEEN 1 AND 200
     OR length(trim(freq)) NOT BETWEEN 1 AND 200 THEN RETURN false; END IF;
  SELECT rxrow.* INTO r FROM public.prescriptions rxrow JOIN public.patients p ON p.id=rxrow.patient_id
    WHERE rxrow.id=rx AND rxrow.patient_id=chart AND rxrow.physician_id=auth.uid()
      AND p.physician_id=auth.uid() AND p.archived_at IS NULL AND rxrow.status='active'
    FOR UPDATE OF rxrow FOR SHARE OF p;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO h FROM private.prescription_regimen_history
    WHERE prescription_id=rx AND patient_id=chart AND physician_id=auth.uid() AND origin<>'initial-record' ORDER BY seq DESC LIMIT 1;
  IF h.id IS DISTINCT FROM expected_event OR r.medication_name IS DISTINCT FROM expected_name
    OR ROW(expected_dose,expected_frequency) IS DISTINCT FROM
      ROW(CASE WHEN h.id IS NULL THEN r.dosage ELSE h.new_dose END,
          CASE WHEN h.id IS NULL THEN r.frequency ELSE h.new_frequency END)
    OR ROW(trim(dose),trim(freq)) IS NOT DISTINCT FROM ROW(expected_dose,expected_frequency) THEN RETURN false; END IF;
  INSERT INTO private.prescription_regimen_history
    (prescription_id,patient_id,physician_id,recorded_by,origin,old_name,new_name,old_dose,new_dose,old_frequency,new_frequency)
  VALUES (rx,chart,auth.uid(),auth.uid(),'chart-entry',r.medication_name,r.medication_name,
    expected_dose,trim(dose),expected_frequency,trim(freq));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION private.record_regimen_change(uuid,uuid,uuid,text,text,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.record_regimen_change(uuid,uuid,uuid,text,text,text,text,text) TO authenticated;

-- Remove cached copies before the old chart linkage disappears. An old note
-- summary containing a dose from a wrong-chart filing is not safe to label merely stale.
CREATE FUNCTION private.discard_regimen_briefs() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='UPDATE' AND ROW(NEW.patient_id,NEW.physician_id) IS NOT DISTINCT FROM ROW(OLD.patient_id,OLD.physician_id)
  THEN RETURN NEW; END IF;
  DELETE FROM public.appointment_briefs b WHERE b.patient_id=OLD.patient_id AND b.physician_id=OLD.physician_id AND
    (b.source_fingerprint @> jsonb_build_array(jsonb_build_object('type','prescription','id',OLD.id)) OR EXISTS(
       SELECT 1 FROM private.prescription_regimen_history h WHERE h.prescription_id=OLD.id
       AND b.source_fingerprint @> jsonb_build_array(jsonb_build_object('type','prescription-history','id',h.id))));
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.discard_regimen_briefs() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER discard_regimen_briefs BEFORE DELETE OR UPDATE OF patient_id,physician_id ON public.prescriptions
FOR EACH ROW EXECUTE FUNCTION private.discard_regimen_briefs();
