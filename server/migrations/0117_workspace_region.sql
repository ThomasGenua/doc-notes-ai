ALTER TABLE public.profiles ADD COLUMN featured_region text NOT NULL DEFAULT 'auto'
  CHECK (featured_region IN ('auto','practice','CA','US','GB','international'));
COMMENT ON COLUMN public.profiles.featured_region IS 'Personal resource discovery preference. Independent of billing, permissions and EMR routing.';

CREATE OR REPLACE FUNCTION public.complete_scribe_setup(
  p_skip boolean DEFAULT false,
  p_full_name text DEFAULT NULL,
  p_specialty text DEFAULT NULL,
  p_license text DEFAULT NULL,
  p_country text DEFAULT NULL,
  p_practice_name text DEFAULT NULL,
  p_npi text DEFAULT NULL,
  p_note_length text DEFAULT 'standard',
  p_note_format text DEFAULT 'mixed',
  p_note_organization text DEFAULT 'soap',
  p_clinic_time_zone text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_completed jsonb;
  v_practice_id uuid;
  v_practice public.practices;
  v_setup jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  -- The unique row serializes concurrent tabs and retries, including a response
  -- lost AFTER commit. Profile, practice + membership, and progress commit together.
  INSERT INTO public.onboarding_progress(user_id) VALUES (v_actor) ON CONFLICT DO NOTHING;
  SELECT completed INTO v_completed FROM public.onboarding_progress
    WHERE user_id = v_actor FOR UPDATE;
  IF v_completed #>> '{scribe_v1,status}' = 'completed' THEN RETURN v_completed; END IF;

  IF coalesce(p_skip, false) THEN
    v_setup := jsonb_build_object('version', 1, 'status', 'skipped');
  ELSE
    IF coalesce(btrim(p_full_name), '') = '' OR length(p_full_name) > 150
      OR p_country IS NULL OR p_country NOT IN ('US', 'CA', 'GB')
      OR p_note_length IS NULL OR p_note_length NOT IN ('brief', 'standard', 'detailed')
      OR p_note_format IS NULL OR p_note_format NOT IN ('mixed', 'bullets', 'prose')
      OR p_note_organization IS NULL OR p_note_organization NOT IN ('soap', 'problem-oriented')
      OR NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_clinic_time_zone)
      OR length(coalesce(p_specialty, '')) > 100 OR length(coalesce(p_license, '')) > 100
      OR length(coalesce(p_practice_name, '')) > 150
      OR (nullif(btrim(p_npi), '') IS NOT NULL AND (p_country <> 'US' OR p_npi !~ '^[0-9]{10}$'))
    THEN RAISE EXCEPTION 'invalid setup fields' USING ERRCODE = '22023'; END IF;

    SELECT practice_id INTO v_practice_id FROM public.practice_members
      WHERE user_id = v_actor AND is_active = true ORDER BY created_at, id LIMIT 1;
    IF v_practice_id IS NULL AND coalesce(btrim(p_practice_name), '') <> '' THEN
      SELECT * INTO v_practice FROM public.create_practice(
        p_name => btrim(p_practice_name), p_country => p_country, p_npi => nullif(btrim(p_npi), ''));
      v_practice_id := v_practice.id;
    END IF;
    INSERT INTO public.profiles(user_id, full_name, specialty, license_number, country,
      note_style_length, note_style_format, note_style_organization)
    VALUES(v_actor, btrim(p_full_name), nullif(btrim(p_specialty), ''), nullif(btrim(p_license), ''),
      p_country, p_note_length, p_note_format, p_note_organization)
    ON CONFLICT (user_id) DO UPDATE SET full_name = EXCLUDED.full_name,
      specialty = EXCLUDED.specialty, license_number = EXCLUDED.license_number,
      country = EXCLUDED.country, note_style_length = EXCLUDED.note_style_length,
      note_style_format = EXCLUDED.note_style_format,
      note_style_organization = EXCLUDED.note_style_organization;
    v_setup := jsonb_build_object('version', 1, 'status', 'completed',
      'practiceId', v_practice_id, 'clinicTimeZone', p_clinic_time_zone, 'savedAt', now());
  END IF;
  v_completed := coalesce(v_completed, '{}'::jsonb) || jsonb_build_object('scribe_v1', v_setup);
  UPDATE public.onboarding_progress SET completed = v_completed WHERE user_id = v_actor;
  RETURN v_completed;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_scribe_setup(boolean,text,text,text,text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_scribe_setup(boolean,text,text,text,text,text,text,text,text,text,text) TO authenticated;
