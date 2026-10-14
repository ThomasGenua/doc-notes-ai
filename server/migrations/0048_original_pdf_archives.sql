-- Old copies remain answer snapshots. Never claim that a regenerated legacy
-- copy is the binary originally downloaded by a clinician.
ALTER TABLE public.clinic_pdf_copies
  ADD COLUMN rendered_pdf bytea,
  ADD COLUMN rendered_sha256 text,
  ADD COLUMN renderer_version text,
  ADD CONSTRAINT pdf_archive_integrity CHECK (
    (rendered_pdf IS NULL AND rendered_sha256 IS NULL AND renderer_version IS NULL)
    OR (rendered_pdf IS NOT NULL AND rendered_sha256 IS NOT NULL AND renderer_version IS NOT NULL
      AND octet_length(rendered_pdf) BETWEEN 1 AND 16777216
      AND rendered_sha256=encode(sha256(rendered_pdf),'hex'))
  );
CREATE FUNCTION public.require_pdf_archive() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.rendered_pdf IS NULL THEN RAISE EXCEPTION 'new approved copies require the rendered artifact'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER require_pdf_archive BEFORE INSERT ON public.clinic_pdf_copies
  FOR EACH ROW EXECUTE FUNCTION public.require_pdf_archive();
