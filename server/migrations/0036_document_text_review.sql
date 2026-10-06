-- Local extraction is a draft, not a chart assertion. Generic data writes may
-- neither invent extraction provenance nor silently approve OCR mistakes.
CREATE TABLE public.document_text_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL UNIQUE REFERENCES public.patient_documents(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  source_path text NOT NULL,
  source_etag text NOT NULL,
  source_sha256 text,
  language text NOT NULL CHECK (language IN ('en','fr','es','pt','zh','ja','it')),
  state text NOT NULL CHECK (state IN ('extracting','draft','approved','failed')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  pages jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(pages)='array' AND jsonb_array_length(pages)<=20 AND octet_length(pages::text)<=1500000),
  failure text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state='approved') = (reviewed_at IS NOT NULL))
);
CREATE INDEX document_text_patient ON public.document_text_reviews(physician_id,patient_id);
ALTER TABLE public.document_text_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_document_text ON public.document_text_reviews TO authenticated
  USING (physician_id=auth.uid() AND EXISTS (
    SELECT 1 FROM public.patient_documents d WHERE d.id=document_id AND d.physician_id=auth.uid() AND d.patient_id=document_text_reviews.patient_id
  ))
  WITH CHECK (physician_id=auth.uid() AND EXISTS (
    SELECT 1 FROM public.patient_documents d JOIN public.patients p ON p.id=d.patient_id
      WHERE d.id=document_id AND d.physician_id=auth.uid() AND d.patient_id=document_text_reviews.patient_id
        AND p.physician_id=auth.uid() AND p.archived_at IS NULL
  ));
GRANT SELECT,INSERT,UPDATE,DELETE ON public.document_text_reviews TO authenticated,service_role;
CREATE FUNCTION public.guard_document_text_review() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF COALESCE(current_setting('app.document_text_write',true),'') <> 'on' THEN
    RAISE EXCEPTION 'use the document review workflow' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patient_documents d JOIN public.patients p ON p.id=d.patient_id
    WHERE d.id=NEW.document_id AND d.patient_id=NEW.patient_id AND d.physician_id=NEW.physician_id
      AND d.file_path=NEW.source_path AND p.physician_id=NEW.physician_id AND p.archived_at IS NULL) THEN
    RAISE EXCEPTION 'document is not on this active chart' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_document_text_review BEFORE INSERT OR UPDATE OR DELETE ON public.document_text_reviews
  FOR EACH ROW EXECUTE FUNCTION public.guard_document_text_review();

-- A reparented or replaced document invalidates the review. Patient merges can
-- safely move the original, but OCR approved on the former chart must be reviewed
-- again. Deleting the original cascades the PHI copy as well.
CREATE FUNCTION public.invalidate_document_text_review() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id OR NEW.physician_id IS DISTINCT FROM OLD.physician_id
     OR NEW.file_path IS DISTINCT FROM OLD.file_path OR NEW.file_type IS DISTINCT FROM OLD.file_type THEN
    DELETE FROM public.document_text_reviews WHERE document_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER invalidate_document_text_review BEFORE UPDATE ON public.patient_documents
  FOR EACH ROW EXECUTE FUNCTION public.invalidate_document_text_review();
