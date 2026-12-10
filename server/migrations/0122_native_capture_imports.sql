CREATE TABLE private.native_capture_imports (
  recording_id uuid PRIMARY KEY REFERENCES public.encounter_recordings ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE, patient_id uuid NOT NULL REFERENCES public.patients ON DELETE CASCADE,
  source_hash text NOT NULL, segments integer NOT NULL CHECK(segments BETWEEN 1 AND 120),
  verified_at timestamptz
);
ALTER TABLE private.native_capture_imports ENABLE ROW LEVEL SECURITY;
CREATE POLICY native_capture_owner ON private.native_capture_imports TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid());
GRANT SELECT,INSERT ON private.native_capture_imports TO authenticated;
GRANT UPDATE(verified_at) ON private.native_capture_imports TO authenticated;

-- The first segment has no reservation yet. Protect that initial window as well as later writes.
CREATE FUNCTION private.guard_native_capture_binding() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog AS $$
DECLARE capture private.native_capture_imports%ROWTYPE;
BEGIN
  SELECT * INTO capture FROM private.native_capture_imports WHERE recording_id=OLD.id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF NEW.physician_id IS DISTINCT FROM OLD.physician_id OR
    (NEW.patient_id IS DISTINCT FROM OLD.patient_id AND EXISTS(SELECT 1 FROM public.patients WHERE id=OLD.patient_id))
    OR (NEW.status='claimed' AND capture.verified_at IS NULL)
    OR (NEW.segment_keys IS DISTINCT FROM OLD.segment_keys AND current_setting('app.recording_upload_write', true) IS DISTINCT FROM 'on')
  THEN RAISE EXCEPTION 'Native capture must retain its chart and verified recording' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_native_capture_binding() FROM PUBLIC;
CREATE TRIGGER native_capture_binding BEFORE UPDATE OF physician_id,patient_id,status,segment_keys ON public.encounter_recordings
FOR EACH ROW EXECUTE FUNCTION private.guard_native_capture_binding();
