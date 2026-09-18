-- merge_patients updates other tables' patient_id columns. Those updates run
-- as SECURITY INVOKER, so they are subject to each table's RLS. Several
-- clinical tables (prescriptions among them) were created with SELECT/INSERT/
-- DELETE policies and never an UPDATE policy, so the reassignment matched
-- zero rows and the duplicate still held the chart after a "successful" merge.
--
-- Reassignment therefore runs as SECURITY DEFINER after the invoker function
-- has already checked that both patients belong to auth.uid(). Archive and
-- the merge event stay invoker-scoped.

CREATE OR REPLACE FUNCTION public.reassign_patient_foreign_keys(p_keep uuid, p_duplicate uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  r record;
  v_moved int := 0;
  v_this int := 0;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.patients WHERE id = p_keep AND physician_id = v_actor
  ) OR NOT EXISTS (
    SELECT 1 FROM public.patients WHERE id = p_duplicate AND physician_id = v_actor
  ) THEN
    RAISE EXCEPTION 'both patients must belong to you' USING ERRCODE = '42501';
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

  RETURN v_moved;
END;
$$;

REVOKE ALL ON FUNCTION public.reassign_patient_foreign_keys(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reassign_patient_foreign_keys(uuid, uuid) TO authenticated;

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
  v_moved int := 0;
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

  v_moved := public.reassign_patient_foreign_keys(p_keep, p_duplicate);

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
    jsonb_build_object('moved', v_moved)
  );

  RETURN public.remember_command(
    'merge_patients',
    p_idempotency_key,
    jsonb_build_object('keep', p_keep, 'duplicate', p_duplicate, 'archived', true, 'moved', v_moved)
  );
END;
$$;
