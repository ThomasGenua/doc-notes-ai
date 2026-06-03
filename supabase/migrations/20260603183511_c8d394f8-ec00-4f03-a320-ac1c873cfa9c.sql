
CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS prev_hash text,
  ADD COLUMN IF NOT EXISTS row_hash text;

CREATE OR REPLACE FUNCTION public.audit_logs_compute_hash()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE last_hash text;
BEGIN
  SELECT row_hash INTO last_hash FROM public.audit_logs
   WHERE row_hash IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1;
  NEW.prev_hash := COALESCE(last_hash, '');
  NEW.row_hash := encode(digest(
    NEW.prev_hash || NEW.id::text || NEW.physician_id::text || NEW.action ||
    NEW.table_name || COALESCE(NEW.record_id::text,'') ||
    COALESCE(NEW.patient_id::text,'') || COALESCE(NEW.old_values::text,'') ||
    COALESCE(NEW.new_values::text,'') || NEW.created_at::text, 'sha256'), 'hex');
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS audit_logs_hash_chain ON public.audit_logs;
CREATE TRIGGER audit_logs_hash_chain BEFORE INSERT ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.audit_logs_compute_hash();

CREATE OR REPLACE FUNCTION public.audit_logs_block_mutations()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'service_role' OR current_user = 'supabase_admin' OR current_user = 'postgres' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only';
END $$;

DROP TRIGGER IF EXISTS audit_logs_no_update ON public.audit_logs;
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.audit_logs_block_mutations();

DROP TRIGGER IF EXISTS audit_logs_no_delete ON public.audit_logs;
CREATE TRIGGER audit_logs_no_delete BEFORE DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.audit_logs_block_mutations();

CREATE TABLE IF NOT EXISTS public.break_glass_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  reason text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '4 hours'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_break_glass_active
  ON public.break_glass_access (physician_id, patient_id, expires_at);

GRANT SELECT, INSERT ON public.break_glass_access TO authenticated;
GRANT ALL ON public.break_glass_access TO service_role;

ALTER TABLE public.break_glass_access ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Physicians create their own break-glass" ON public.break_glass_access;
CREATE POLICY "Physicians create their own break-glass"
  ON public.break_glass_access FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = physician_id AND length(reason) >= 10);

DROP POLICY IF EXISTS "Physicians view their own break-glass" ON public.break_glass_access;
CREATE POLICY "Physicians view their own break-glass"
  ON public.break_glass_access FOR SELECT TO authenticated
  USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Admins view all break-glass" ON public.break_glass_access;
CREATE POLICY "Admins view all break-glass"
  ON public.break_glass_access FOR SELECT TO authenticated
  USING (private.has_role(auth.uid(), 'admin'::text));

CREATE OR REPLACE FUNCTION public.has_break_glass(_physician_id uuid, _patient_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.break_glass_access
    WHERE physician_id = _physician_id AND patient_id = _patient_id AND expires_at > now()
  );
$$;

GRANT EXECUTE ON FUNCTION public.has_break_glass(uuid, uuid) TO authenticated;
