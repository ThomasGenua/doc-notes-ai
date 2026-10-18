-- Filing receipts must continue to name the chart and bytes actually reviewed.
-- Generic document metadata editing must not silently move/replace that copy.
CREATE FUNCTION public.guard_filed_intake_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.id,NEW.physician_id,NEW.patient_id,NEW.file_path,NEW.file_type,NEW.file_size)
     IS DISTINCT FROM ROW(OLD.id,OLD.physician_id,OLD.patient_id,OLD.file_path,OLD.file_type,OLD.file_size)
     AND EXISTS(SELECT 1 FROM public.document_intake_filings WHERE document_id=OLD.id) THEN
    RAISE EXCEPTION 'filed intake copy identity is immutable; retain its original filing history' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_filed_intake_document BEFORE UPDATE ON public.patient_documents
  FOR EACH ROW EXECUTE FUNCTION public.guard_filed_intake_document();
