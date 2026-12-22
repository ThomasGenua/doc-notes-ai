-- A screening a patient fills in on the portal now reaches their clinician.
--
-- The portal saves a PHQ-9, a GAD-7 or a social needs check-in without saying
-- which physician it is for: the patient's browser has no business naming one.
-- Nothing on this side filled it in either. Physicians read both tables by
-- physician_id, so every one of these was stored where no clinician could ever
-- see it — an answer of "nearly every day" to thoughts of self-harm included —
-- while the patient was told "Screening submitted".
--
-- Two triggers on each table. The first puts the patient's own physician on the
-- row; for a portal account it does so whatever was sent, so a patient cannot
-- file one into another physician's list. The second tells that physician, in
-- the alerts the dashboard, the chart and the notifications screen already
-- show, and marks two answers critical: self-harm on the PHQ-9, and not feeling
-- safe at home.

CREATE OR REPLACE FUNCTION private.stamp_screening_physician()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.physician_id IS NULL OR NEW.patient_id = private.current_portal_patient_id() THEN
    SELECT p.physician_id INTO NEW.physician_id
      FROM public.patients p
     WHERE p.id = NEW.patient_id;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION private.announce_portal_screening()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- Read as JSON because the two tables name their result differently
  -- (severity, risk_level) and one function serves both.
  v_row jsonb := to_jsonb(NEW);
  v_answers jsonb := COALESCE(v_row->'responses', '{}'::jsonb);
  v_kind text := lower(regexp_replace(COALESCE(v_row->>'screening_type', ''), '[^A-Za-z0-9]', '', 'g'));
  v_patient text;
  v_severity text := 'info';
  v_title text;
  v_detail text;
BEGIN
  -- Only what the patient sent themselves. A clinician who records one in the
  -- chart does not need telling.
  IF NEW.physician_id IS NULL OR NEW.completed_by IS DISTINCT FROM 'patient' THEN
    RETURN NEW;
  END IF;
  -- An update announces once, when the row first gets its physician.
  IF TG_OP = 'UPDATE' AND OLD.physician_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT btrim(concat_ws(' ', p.first_name, p.last_name)) INTO v_patient
    FROM public.patients p
   WHERE p.id = NEW.patient_id;

  IF v_kind = 'phq9' AND v_answers->>'q9' IN ('1', '2', '3') THEN
    v_severity := 'critical';
    v_title := 'Patient reported thoughts of self-harm';
    v_detail := format(
      'PHQ-9 question 9, answered on the patient portal: %s. Total score %s. Open the chart to read every answer.',
      CASE v_answers->>'q9' WHEN '1' THEN 'several days' WHEN '2' THEN 'more than half the days' ELSE 'nearly every day' END,
      v_row->>'total_score');
  ELSIF v_kind = 'prapare' AND v_answers->>'interpersonal_safety' = 'false' THEN
    v_severity := 'critical';
    v_title := 'Patient does not feel safe at home';
    v_detail := 'Social needs check-in, answered on the patient portal. Open the chart to read every answer.';
  ELSE
    v_title := format('%s completed on the patient portal', v_row->>'screening_type');
    v_detail := format('Score %s (%s). Open the chart to read every answer.',
      v_row->>'total_score', COALESCE(v_row->>'severity', v_row->>'risk_level', 'not graded'));
  END IF;

  INSERT INTO public.clinical_alerts
    (physician_id, patient_id, patient_name, alert_type, severity, title, description, source_id)
  VALUES
    (NEW.physician_id, NEW.patient_id, v_patient, 'patient-screening', v_severity, v_title, v_detail, NEW.id);
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION private.stamp_screening_physician() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.announce_portal_screening() FROM PUBLIC;

DROP TRIGGER IF EXISTS stamp_behavioral_screening_physician ON public.behavioral_screenings;
CREATE TRIGGER stamp_behavioral_screening_physician
  BEFORE INSERT ON public.behavioral_screenings
  FOR EACH ROW EXECUTE FUNCTION private.stamp_screening_physician();

DROP TRIGGER IF EXISTS stamp_sdoh_screening_physician ON public.sdoh_screenings;
CREATE TRIGGER stamp_sdoh_screening_physician
  BEFORE INSERT ON public.sdoh_screenings
  FOR EACH ROW EXECUTE FUNCTION private.stamp_screening_physician();

DROP TRIGGER IF EXISTS announce_behavioral_screening ON public.behavioral_screenings;
CREATE TRIGGER announce_behavioral_screening
  AFTER INSERT OR UPDATE OF physician_id ON public.behavioral_screenings
  FOR EACH ROW EXECUTE FUNCTION private.announce_portal_screening();

DROP TRIGGER IF EXISTS announce_sdoh_screening ON public.sdoh_screenings;
CREATE TRIGGER announce_sdoh_screening
  AFTER INSERT OR UPDATE OF physician_id ON public.sdoh_screenings
  FOR EACH ROW EXECUTE FUNCTION private.announce_portal_screening();

-- The ones already sent. Nobody has read them, so each raises its alert now.
UPDATE public.behavioral_screenings s
   SET physician_id = p.physician_id
  FROM public.patients p
 WHERE p.id = s.patient_id AND s.physician_id IS NULL AND s.completed_by = 'patient';

UPDATE public.sdoh_screenings s
   SET physician_id = p.physician_id
  FROM public.patients p
 WHERE p.id = s.patient_id AND s.physician_id IS NULL AND s.completed_by = 'patient';
