ALTER TABLE public.appointments
  ADD COLUMN import_source_id text,
  ADD COLUMN import_payload jsonb;

CREATE UNIQUE INDEX appointments_import_source_unique
  ON public.appointments (physician_id, import_source_id)
  WHERE import_source_id IS NOT NULL;

-- Preview does not persist staging data or patient names. Confirmation repeats
-- every check under the same physician lock used by ordinary scheduling.
CREATE OR REPLACE FUNCTION public.review_appointment_import(
  p_rows jsonb,
  p_time_zone text,
  p_confirm boolean DEFAULT false
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  actor uuid := auth.uid();
  zone text := coalesce(nullif(current_setting('app.clinic_time_zone', true), ''), 'America/Toronto');
  item jsonb;
  payload jsonb;
  pending jsonb := '[]'::jsonb;
  results jsonb := '[]'::jsonb;
  result jsonb;
  prior jsonb;
  existing public.appointments;
  patient public.patients;
  v_patient_id uuid;
  v_patient_name text;
  starts timestamptz;
  duration integer;
  problem text;
  duplicate_id uuid;
  saved_id uuid;
  row_no integer;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501'; END IF;
  IF p_time_zone IS DISTINCT FROM zone THEN
    RAISE EXCEPTION 'Clinic timezone differs from the server. Ask your administrator to align the configuration.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Expected an array of appointment rows' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_rows) NOT BETWEEN 1 AND 100 OR octet_length(p_rows::text) > 524288 THEN
    RAISE EXCEPTION 'Import must contain 1-100 rows within the size limit' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(actor::text, 0));
  FOR item IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    problem := NULL;
    duplicate_id := NULL;
    v_patient_id := NULL;
    row_no := NULL;
    payload := NULL;
    BEGIN
      IF jsonb_typeof(item) <> 'object'
        OR coalesce(item->>'row_number', '') !~ '^[0-9]{1,5}$'
      THEN RAISE EXCEPTION 'Invalid record number'; END IF;
      row_no := (item->>'row_number')::integer;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(results) r WHERE (r->>'row_number')::integer = row_no) THEN
        RAISE EXCEPTION 'Repeated record number';
      END IF;
      IF EXISTS (
        SELECT 1 FROM unnest(ARRAY['external_id','patient_id','patient_name','scheduled_at','duration_minutes','appointment_type','notes']) key
        WHERE jsonb_typeof(item->key) IS DISTINCT FROM 'string'
      ) THEN RAISE EXCEPTION 'Every CSV field must be a string'; END IF;
      IF item->>'external_id' !~ '^[A-Za-z0-9._:-]{1,100}$' THEN RAISE EXCEPTION 'Invalid external_id'; END IF;
      IF btrim(item->>'patient_name') = '' OR length(item->>'patient_name') > 200
        OR length(item->>'notes') > 2000
      THEN RAISE EXCEPTION 'Patient name is required (maximum 200 characters); notes maximum 2000'; END IF;
      IF item->>'patient_name' ~ '[[:cntrl:]]'
        OR regexp_replace(item->>'notes', E'[\\t\\n\\r]', '', 'g') ~ '[[:cntrl:]]'
      THEN RAISE EXCEPTION 'Invalid control characters in patient name or notes'; END IF;
      IF item->>'appointment_type' NOT IN ('new-patient','follow-up','urgent','telehealth','annual-physical')
        OR item->>'duration_minutes' NOT IN ('15','30','45','60','90')
      THEN RAISE EXCEPTION 'Invalid appointment type or duration'; END IF;
      IF item->>'scheduled_at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:00[+-][0-9]{2}:[0-9]{2}$'
        OR left(item->>'scheduled_at', 4) < '1900'
      THEN RAISE EXCEPTION 'Use YYYY-MM-DDTHH:mm:00 with an explicit clinic UTC offset'; END IF;
      starts := (item->>'scheduled_at')::timestamptz;
      IF to_char(starts AT TIME ZONE zone, 'YYYY-MM-DD"T"HH24:MI:SS') <> left(item->>'scheduled_at', 19)
        OR (starts AT TIME ZONE zone) - (starts AT TIME ZONE 'UTC')
          <> ((right(item->>'scheduled_at', 6))::interval)
      THEN RAISE EXCEPTION 'Date, time or UTC offset does not match the clinic timezone'; END IF;
      duration := (item->>'duration_minutes')::integer;
      v_patient_name := btrim(item->>'patient_name');
      IF item->>'patient_id' <> '' THEN
        IF item->>'patient_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          RAISE EXCEPTION 'Invalid patient UUID';
        END IF;
        v_patient_id := (item->>'patient_id')::uuid;
        SELECT * INTO patient FROM public.patients pt WHERE pt.id = v_patient_id AND pt.physician_id = actor
          AND pt.archived_at IS NULL AND coalesce(pt.archive_reason, '') NOT LIKE 'merged into %'
          FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Patient ID is not available in your active patient records'; END IF;
        -- An ID is the only matching key. A mismatched label is refused, not
        -- silently replaced with a different person's name.
        IF v_patient_name <> btrim(patient.first_name || ' ' || patient.last_name) THEN
          RAISE EXCEPTION 'Patient name does not match the supplied patient ID; verify the source';
        END IF;
      ELSIF p_confirm AND item->'reviewed_unlinked' IS DISTINCT FROM 'true'::jsonb THEN
        RAISE EXCEPTION 'Explicit review is required to save this appointment without a patient link';
      END IF;
      payload := jsonb_build_object('external_id', item->>'external_id', 'patient_id', v_patient_id,
        'patient_name', v_patient_name, 'scheduled_at', to_char(starts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'duration_minutes', duration,
        'appointment_type', item->>'appointment_type', 'notes', nullif(item->>'notes', ''));
      SELECT * INTO existing FROM public.appointments a
        WHERE a.physician_id = actor AND a.import_source_id = item->>'external_id';
      IF FOUND THEN
        IF existing.import_payload IS DISTINCT FROM payload THEN
          RAISE EXCEPTION 'external_id was already imported with different data; manage the existing appointment instead';
        END IF;
        duplicate_id := existing.id;
      ELSE
        SELECT a.id INTO duplicate_id FROM public.appointments a WHERE a.physician_id = actor
          AND a.scheduled_at = starts AND a.patient_id IS NOT DISTINCT FROM v_patient_id
          AND a.patient_name = v_patient_name AND a.appointment_type = item->>'appointment_type'
          AND a.duration_minutes = duration AND a.status NOT IN ('cancelled', 'no-show')
          AND a.notes IS NOT DISTINCT FROM nullif(item->>'notes', '')
          LIMIT 1;
        IF duplicate_id IS NULL AND EXISTS (
          SELECT 1 FROM public.appointments a WHERE a.physician_id = actor
            AND a.status NOT IN ('cancelled','no-show')
            AND tstzrange(a.scheduled_at, a.scheduled_at + make_interval(mins => a.duration_minutes), '[)')
              && tstzrange(starts, starts + make_interval(mins => duration), '[)')
        ) THEN RAISE EXCEPTION 'Overlaps an existing appointment; manage conflicts in the schedule before importing'; END IF;
      END IF;
      FOR prior IN SELECT value FROM jsonb_array_elements(pending) LOOP
        IF prior->>'external_id' = payload->>'external_id' THEN
          RAISE EXCEPTION 'Repeated external_id in this file';
        END IF;
        IF duplicate_id IS NULL AND tstzrange((prior->>'scheduled_at')::timestamptz,
          (prior->>'scheduled_at')::timestamptz + make_interval(mins => (prior->>'duration_minutes')::integer), '[)')
          && tstzrange(starts, starts + make_interval(mins => duration), '[)')
        THEN RAISE EXCEPTION 'Overlaps an earlier row in this import'; END IF;
      END LOOP;
    EXCEPTION
      WHEN raise_exception THEN problem := SQLERRM;
      WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR interval_field_overflow OR SQLSTATE '22009' THEN
        problem := 'Invalid patient ID, date, time or UTC offset';
    END;
    result := jsonb_build_object('row_number', row_no,
      'status', CASE WHEN problem IS NOT NULL THEN 'error' WHEN duplicate_id IS NOT NULL THEN 'duplicate' ELSE 'ready' END,
      'message', coalesce(problem, CASE WHEN duplicate_id IS NOT NULL THEN 'Already scheduled; will not create another appointment'
        WHEN v_patient_id IS NULL THEN 'Unlinked: review identity before saving without a chart link' ELSE 'Verified patient ID; review before saving' END),
      'patient_name', CASE WHEN problem IS NULL THEN v_patient_name ELSE NULL END,
      'appointment_id', duplicate_id);
    results := results || jsonb_build_array(result);
    IF problem IS NULL AND duplicate_id IS NULL THEN
      pending := pending || jsonb_build_array(payload || jsonb_build_object('row_number', row_no));
    END IF;
  END LOOP;
  IF NOT coalesce(p_confirm, false) OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(results) r WHERE r->>'status' = 'error'
  ) THEN RETURN results; END IF;
  FOR payload IN SELECT value FROM jsonb_array_elements(pending) LOOP
    INSERT INTO public.appointments (physician_id, patient_id, patient_name, scheduled_at,
      duration_minutes, appointment_type, notes, status, overlap_override,
      import_source_id, import_payload, last_event_reason)
    VALUES (actor, (payload->>'patient_id')::uuid, payload->>'patient_name', (payload->>'scheduled_at')::timestamptz,
      (payload->>'duration_minutes')::integer, payload->>'appointment_type', payload->>'notes',
      'scheduled', false, payload->>'external_id', payload - 'row_number', 'Clinician-reviewed CSV import')
    RETURNING id INTO saved_id;
    SELECT jsonb_agg(CASE WHEN r->>'row_number' = payload->>'row_number'
      THEN r || jsonb_build_object('status', 'imported', 'message', 'Appointment imported', 'appointment_id', saved_id)
      ELSE r END) INTO results FROM jsonb_array_elements(results) r;
  END LOOP;
  RETURN results;
END;
$$;
REVOKE ALL ON FUNCTION public.review_appointment_import(jsonb,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.review_appointment_import(jsonb,text,boolean) TO authenticated;
