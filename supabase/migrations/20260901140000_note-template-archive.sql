-- Templates are archived, never deleted.
--
-- patient_notes.template_name records provenance as TEXT and is deliberately
-- not a foreign key, so that "renaming or deleting a template must not alter
-- or orphan a signed note" (20260813100000). That decision is right and this
-- keeps it: a signed note's provenance stays a name, unaffected by anything
-- done to the template afterwards.
--
-- But it also means the database cannot answer "is this template in use?" —
-- there is no reference to count. A hard delete is therefore unguardable: the
-- clinician mid-draft on that template loses the section structure they were
-- writing into, and nothing can warn them. Archiving removes it from selection
-- while leaving it intact, which makes the dangerous case impossible rather
-- than merely unlikely, and is why the pilot editor offers no delete at all.
ALTER TABLE public.note_templates
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

COMMENT ON COLUMN public.note_templates.archived_at IS
  'When the clinician retired this template. Archived templates are hidden from selection but keep working for notes already using them. Null = active.';

-- Selection reads active templates for one physician on every scribe load, so
-- the partial index matches that query rather than the whole table.
CREATE INDEX IF NOT EXISTS note_templates_active_idx
  ON public.note_templates (physician_id)
  WHERE archived_at IS NULL;

-- An archived template must not remain the default: the default is what the
-- scribe falls back to, and pointing it at a hidden template would leave the
-- clinician with a template they cannot see and cannot change.
CREATE OR REPLACE FUNCTION public.clear_default_on_archive()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL THEN
    NEW.is_default := false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS note_templates_clear_default_on_archive ON public.note_templates;
CREATE TRIGGER note_templates_clear_default_on_archive
  BEFORE UPDATE ON public.note_templates
  FOR EACH ROW
  EXECUTE FUNCTION public.clear_default_on_archive();
