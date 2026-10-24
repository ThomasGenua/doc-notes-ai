-- Physician-scoped history and server-side recovery; never exposed by /data.
CREATE TABLE public.patient_instruction_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  instruction_id uuid REFERENCES public.patient_instructions(id) ON DELETE SET NULL,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  content_version bigint NOT NULL,
  content_hash text NOT NULL,
  source_text text NOT NULL,
  translated_text text,
  language text NOT NULL,
  change_reason text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(instruction_id, content_version)
);
ALTER TABLE public.patient_instruction_versions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.patient_instruction_versions TO authenticated;
CREATE POLICY own_instruction_versions ON public.patient_instruction_versions FOR ALL TO authenticated
  USING (physician_id=auth.uid()) WITH CHECK (physician_id=auth.uid());

INSERT INTO public.patient_instruction_versions
  (instruction_id,patient_id,physician_id,content_version,content_hash,source_text,translated_text,language,change_reason)
SELECT id,patient_id,physician_id,content_version,public.instruction_content_hash(i),source_text,translated_text,language,'history_started'
FROM public.patient_instructions i;

CREATE FUNCTION public.capture_instruction_version() RETURNS trigger LANGUAGE plpgsql
SET search_path=public,extensions AS $$
BEGIN
  IF TG_OP='INSERT' OR public.instruction_content_hash(NEW) IS DISTINCT FROM public.instruction_content_hash(OLD) THEN
    INSERT INTO public.patient_instruction_versions
      (instruction_id,patient_id,physician_id,content_version,content_hash,source_text,translated_text,language,change_reason)
    VALUES (NEW.id,NEW.patient_id,NEW.physician_id,NEW.content_version,public.instruction_content_hash(NEW),
      NEW.source_text,NEW.translated_text,NEW.language,
      COALESCE(NULLIF(current_setting('app.instruction_change_reason',true),''),'translation_or_creation'));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER capture_instruction_version AFTER INSERT OR UPDATE ON public.patient_instructions
  FOR EACH ROW EXECUTE FUNCTION public.capture_instruction_version();

CREATE TABLE public.patient_instruction_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  note_id uuid REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  source_text text NOT NULL DEFAULT '' CHECK (length(source_text)<=30000),
  language text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','submitted','discarded')),
  request_key uuid NOT NULL DEFAULT gen_random_uuid(),
  mutation_id uuid NOT NULL,
  payload_hash text NOT NULL,
  submitted_instruction_id uuid REFERENCES public.patient_instructions(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX instruction_draft_note_scope ON public.patient_instruction_drafts(physician_id,patient_id,note_id) WHERE note_id IS NOT NULL;
CREATE UNIQUE INDEX instruction_draft_chart_scope ON public.patient_instruction_drafts(physician_id,patient_id) WHERE note_id IS NULL;
ALTER TABLE public.patient_instruction_drafts ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.patient_instruction_drafts TO authenticated;
CREATE POLICY own_instruction_drafts ON public.patient_instruction_drafts FOR ALL TO authenticated
  USING (physician_id=auth.uid()) WITH CHECK (physician_id=auth.uid());
COMMENT ON TABLE public.patient_instruction_drafts IS 'Unsent chart text, stored only on the authenticated server. Discard/submission clears text but retains a version tombstone to reject stale autosaves.';
