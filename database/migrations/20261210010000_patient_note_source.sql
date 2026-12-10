ALTER TABLE public.patient_notes
  ADD COLUMN note_source text CHECK (note_source = 'image/upload');

COMMENT ON COLUMN public.patient_notes.note_source IS
  'Written-page provenance. NULL for notes with no recorded source.';

-- The signing hash predates this field. Preserve the origin recorded at creation,
-- including on older signed records whose origin is unknown.
CREATE FUNCTION public.preserve_patient_note_source() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'note source cannot be changed' USING ERRCODE = '42501';
END $$;

CREATE TRIGGER preserve_patient_note_source BEFORE UPDATE OF note_source ON public.patient_notes
  FOR EACH ROW WHEN (OLD.note_source IS DISTINCT FROM NEW.note_source)
  EXECUTE FUNCTION public.preserve_patient_note_source();
