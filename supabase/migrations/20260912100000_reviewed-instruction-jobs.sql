-- Durable translation jobs and append-only, content-bound review records.
ALTER TABLE public.patient_instructions ADD COLUMN content_version bigint NOT NULL DEFAULT 1;

CREATE FUNCTION public.instruction_content_hash(r public.patient_instructions)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public, extensions AS $$
  SELECT encode(digest(jsonb_build_array(r.id, r.patient_id, r.note_id,
    r.content_version, r.source_text, r.language, r.translated_text)::text, 'sha256'), 'hex')
$$;

CREATE TABLE public.patient_instruction_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  instruction_id uuid REFERENCES public.patient_instructions(id) ON DELETE SET NULL,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  content_hash text NOT NULL CHECK (length(content_hash) = 64),
  action text NOT NULL CHECK (action IN ('reviewed', 'released', 'unreleased', 'printed')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(instruction_id, physician_id, content_hash, action)
);
ALTER TABLE public.patient_instruction_reviews ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.patient_instruction_reviews TO authenticated;
CREATE POLICY own_instruction_reviews ON public.patient_instruction_reviews
  FOR ALL TO authenticated USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());

CREATE TABLE public.instruction_translation_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  instruction_id uuid NOT NULL UNIQUE REFERENCES public.patient_instructions(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  idempotency_key uuid NOT NULL,
  request_hash text NOT NULL,
  boundary_fingerprint text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'failed', 'completed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  lease_token uuid,
  lease_until timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(physician_id, idempotency_key)
);
ALTER TABLE public.instruction_translation_jobs ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.instruction_translation_jobs TO authenticated;
CREATE POLICY own_instruction_jobs ON public.instruction_translation_jobs
  FOR ALL TO authenticated USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());
CREATE INDEX instruction_jobs_queue ON public.instruction_translation_jobs(created_at) WHERE status = 'queued';

CREATE FUNCTION public.guard_instruction_review() RETURNS trigger LANGUAGE plpgsql
SET search_path = public, extensions AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.content_version := 1;
    IF NEW.released_to_patient THEN RAISE EXCEPTION 'New instructions require review before release' USING ERRCODE = '23514'; END IF;
  ELSE
    IF ROW(NEW.source_text, NEW.translated_text, NEW.language, NEW.patient_id, NEW.note_id)
      IS DISTINCT FROM ROW(OLD.source_text, OLD.translated_text, OLD.language, OLD.patient_id, OLD.note_id) THEN
      NEW.content_version := OLD.content_version + 1;
      NEW.released_to_patient := false;
      NEW.released_at := null;
    ELSE
      NEW.content_version := OLD.content_version;
    END IF;
    IF NEW.released_to_patient AND NOT OLD.released_to_patient AND NOT EXISTS (
      SELECT 1 FROM public.patient_instruction_reviews r WHERE r.instruction_id = NEW.id
        AND r.physician_id = NEW.physician_id AND r.action = 'reviewed'
        AND r.content_hash = public.instruction_content_hash(NEW)
    ) THEN
      RAISE EXCEPTION 'Review this exact version before release' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_instruction_review BEFORE INSERT OR UPDATE ON public.patient_instructions
  FOR EACH ROW EXECUTE FUNCTION public.guard_instruction_review();
