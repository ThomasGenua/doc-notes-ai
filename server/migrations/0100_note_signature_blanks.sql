-- Enforce the editor's standalone *** marker on NEW signatures on every write
-- path. The note body can be saved as a draft; do not change historical records,
-- markdown emphasis, source transcripts, or chart-merge bookkeeping.
CREATE FUNCTION private.require_completed_note_blanks() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.signed_at IS NOT NULL OR OLD.status = 'approved' THEN RETURN NULL; END IF;
  END IF;
  RAISE EXCEPTION 'Fill or remove the unfilled blanks before signing the note.'
    USING ERRCODE = '23514', CONSTRAINT = 'note_signature_unfilled_blank';
END;
$$;
REVOKE ALL ON FUNCTION private.require_completed_note_blanks() FROM PUBLIC;
-- AFTER sees the final signing fields set by the note-integrity trigger.
-- Match separators positively: a plain C database must not mistake the
-- letters in ***診察*** for punctuation. Include common non-ASCII delimiters
-- explicitly for minimal libc locales; a longer asterisk run is not a blank.
CREATE TRIGGER require_completed_note_blanks AFTER INSERT OR UPDATE ON public.patient_notes
FOR EACH ROW WHEN ((NEW.signed_at IS NOT NULL OR NEW.status = 'approved')
  AND NEW.notes ~ '(^|[[:space:][:punct:][:cntrl:]，。；：、！？（）【】«»“”‘’…—–])(?<![*])[*]{3}(?![*])($|[[:space:][:punct:][:cntrl:]，。；：、！？（）【】«»“”‘’…—–])')
EXECUTE FUNCTION private.require_completed_note_blanks();
