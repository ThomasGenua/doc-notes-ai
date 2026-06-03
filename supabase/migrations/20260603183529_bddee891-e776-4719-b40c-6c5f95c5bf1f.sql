
-- Pin search path on remaining trigger fn
CREATE OR REPLACE FUNCTION public.audit_logs_block_mutations()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user = 'service_role' OR current_user = 'supabase_admin' OR current_user = 'postgres' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only';
END $$;

-- These are trigger fns; revoke execute so they aren't callable via the API
REVOKE EXECUTE ON FUNCTION public.audit_logs_compute_hash() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.audit_logs_block_mutations() FROM PUBLIC, anon, authenticated;

-- Move has_break_glass into the private schema (mirrors has_role)
CREATE OR REPLACE FUNCTION private.has_break_glass(_physician_id uuid, _patient_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.break_glass_access
    WHERE physician_id = _physician_id AND patient_id = _patient_id AND expires_at > now()
  );
$$;

DROP FUNCTION IF EXISTS public.has_break_glass(uuid, uuid);
