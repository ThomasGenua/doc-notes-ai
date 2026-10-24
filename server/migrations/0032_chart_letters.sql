-- Exact, append-only snapshots. Saving is neither signing nor delivery.
CREATE TABLE public.chart_letters (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  patient_name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('referral_letter', 'work_note')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  text text NOT NULL CHECK (length(text) BETWEEN 1 AND 100000),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  recipient text NOT NULL DEFAULT '' CHECK (length(recipient) <= 300),
  content_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chart_letters_history ON public.chart_letters (physician_id, patient_id, created_at DESC, id DESC);
ALTER TABLE public.chart_letters ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_chart_letters ON public.chart_letters TO authenticated
  USING (physician_id = auth.uid() AND EXISTS (
    SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid()
  ))
  WITH CHECK (physician_id = auth.uid() AND EXISTS (
    SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid() AND p.archived_at IS NULL
  ));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chart_letters TO authenticated, service_role;

CREATE FUNCTION public.freeze_chart_letter() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.content_hash := encode(digest(NEW.text, 'sha256'), 'hex');
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND public.patient_merge_reparents_only(to_jsonb(OLD), to_jsonb(NEW), ARRAY[]::text[]) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND public.destructive_purge_allowed() THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'saved letters are immutable; save a new snapshot' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER freeze_chart_letter BEFORE INSERT OR UPDATE OR DELETE ON public.chart_letters
  FOR EACH ROW EXECUTE FUNCTION public.freeze_chart_letter();
