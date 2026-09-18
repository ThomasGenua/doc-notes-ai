
-- Phase 2: SDOH screening -> auto care_gaps + sdoh_factors
-- Z-code mapping (ICD-10 Z55-Z65)

CREATE OR REPLACE FUNCTION public.sdoh_screening_autogen()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r jsonb := NEW.responses;
  pt_name text;
  mapping jsonb := jsonb_build_object(
    'food_insecurity',     jsonb_build_object('label','Food insecurity',       'z','Z59.41', 'gap','SDOH: Food insecurity'),
    'housing_instability', jsonb_build_object('label','Housing instability',   'z','Z59.811','gap','SDOH: Housing instability'),
    'transportation',      jsonb_build_object('label','Transportation barrier','z','Z59.82', 'gap','SDOH: Transportation barrier'),
    'utilities',           jsonb_build_object('label','Utility insecurity',    'z','Z59.12', 'gap','SDOH: Utility insecurity'),
    'interpersonal_safety',jsonb_build_object('label','Personal safety risk',  'z','Z65.4',  'gap','SDOH: Personal safety risk')
  );
  k text;
  triggered boolean;
  entry jsonb;
BEGIN
  SELECT (first_name || ' ' || last_name) INTO pt_name
    FROM public.patients WHERE id = NEW.patient_id;

  FOR k IN SELECT jsonb_object_keys(mapping) LOOP
    entry := mapping->k;
    triggered := FALSE;
    -- boolean-answer questions: TRUE = worry (food/housing/utility), FALSE = no reliable transport / not safe
    IF k IN ('food_insecurity','housing_instability','utilities') THEN
      triggered := (r->>k)::text IN ('true','True','TRUE','yes','Yes');
    ELSIF k IN ('transportation','interpersonal_safety') THEN
      triggered := (r->>k)::text IN ('false','False','FALSE','no','No');
    END IF;

    IF triggered THEN
      -- upsert active sdoh_factors row
      INSERT INTO public.sdoh_factors (patient_id, factor_type, severity, status, description, z_code, first_identified_at)
      SELECT NEW.patient_id, k, 'moderate', 'active', entry->>'label', entry->>'z', NEW.completed_at
      WHERE NOT EXISTS (
        SELECT 1 FROM public.sdoh_factors
         WHERE patient_id = NEW.patient_id AND factor_type = k AND status = 'active'
      );

      -- create care gap (skip if already open)
      INSERT INTO public.care_gaps (physician_id, patient_id, patient_name, gap_type, description, status, priority, due_date)
      SELECT NEW.physician_id, NEW.patient_id, COALESCE(pt_name,'Patient'),
             'sdoh', (entry->>'gap') || ' (Z-code ' || (entry->>'z') || ')',
             'open',
             CASE WHEN k = 'interpersonal_safety' THEN 'high' ELSE 'medium' END,
             (NEW.completed_at::date + INTERVAL '30 days')::date
      WHERE NEW.physician_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.care_gaps
           WHERE patient_id = NEW.patient_id
             AND gap_type = 'sdoh'
             AND status = 'open'
             AND description LIKE (entry->>'gap') || '%'
        );
    END IF;
  END LOOP;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sdoh_screening_autogen ON public.sdoh_screenings;
CREATE TRIGGER trg_sdoh_screening_autogen
AFTER INSERT ON public.sdoh_screenings
FOR EACH ROW EXECUTE FUNCTION public.sdoh_screening_autogen();
