-- Letter templates move out of the browser.
--
-- src/utils/letterMerge.ts kept them in localStorage under 'letter_templates_v1'
-- and phiStorage.ts listed the key as the last entry in
-- RETAINED_BROWSER_STORES — exposed, and deliberately not purged at sign-out
-- because the browser held the only copy.
--
-- That entry described the contents as:
--
--   'letter drafts carrying merged patient detail — the only copy'
--
-- which overstates it, and the overstatement is worth correcting rather than
-- repeating. A stored template holds merge *tokens* — `{{patient.firstName}}`,
-- `{{patient.dob}}` — not values. The merge happens in the browser at download
-- time in LetterTemplatesView.downloadMerged and the merged text is written to
-- a .txt file, never back to storage. So the store does not automatically
-- contain patient data.
--
-- What it does contain is a free-text body in a clinical application, which a
-- clinician can and will type patient detail into ("re: Mrs Okonkwo's biopsy
-- result"). Treating it as capable of holding PHI is right; claiming it always
-- does was not.
--
-- The reason to move it is therefore only partly exposure. The other half is
-- that a template is work product with no copy anywhere: LetterTemplatesView
-- seeds two starter templates per browser and saves edits per browser, so a
-- clinician who moves to a second workstation finds their letters gone, a
-- cleared cache destroys them, and nothing backs them up. A table fixes that
-- and brings the free-text body under RLS and the audit trigger at the same
-- time.

CREATE TABLE IF NOT EXISTS public.letter_templates (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    physician_id uuid REFERENCES public.users(id) ON DELETE CASCADE NOT NULL,
    name text NOT NULL,
    -- Both stored as typed, tokens and all. Substitution is a render-time
    -- concern; storing merged output would turn a template into a record about
    -- a specific patient, which is not what this table is for.
    subject text NOT NULL DEFAULT '',
    body text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.letter_templates IS
  'Reusable patient-correspondence templates. Bodies are free text and may contain patient detail, so the table is under RLS and audited. Moved out of localStorage; see src/lib/phiStorage.ts.';

GRANT SELECT, INSERT, UPDATE, DELETE ON public.letter_templates TO authenticated;
GRANT ALL ON public.letter_templates TO service_role;

ALTER TABLE public.letter_templates ENABLE ROW LEVEL SECURITY;

-- Physician-scoped with no practice arm, like saved_searches and unlike
-- vaccine_lots.
--
-- The argument for a practice arm is real — a recall letter is usually the
-- clinic's, not one clinician's, and every member re-typing it is waste. It is
-- refused here anyway, for two reasons. The body is free text that may carry a
-- patient's details, and widening read access across a practice for a field
-- that may contain PHI is not something a migration should do quietly. And the
-- application has no concept of publishing a template: there is no shared/private
-- switch in LetterTemplatesView, so a practice arm would share every draft
-- including the half-written one, with no control to turn it off.
--
-- A practice-wide template library is a feature with a UI attached. It is not
-- this migration.
DROP POLICY IF EXISTS "Physicians can view their own letter templates" ON public.letter_templates;
CREATE POLICY "Physicians can view their own letter templates"
    ON public.letter_templates FOR SELECT
    TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can insert their own letter templates" ON public.letter_templates;
CREATE POLICY "Physicians can insert their own letter templates"
    ON public.letter_templates FOR INSERT
    TO authenticated WITH CHECK (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can update their own letter templates" ON public.letter_templates;
CREATE POLICY "Physicians can update their own letter templates"
    ON public.letter_templates FOR UPDATE
    TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can delete their own letter templates" ON public.letter_templates;
CREATE POLICY "Physicians can delete their own letter templates"
    ON public.letter_templates FOR DELETE
    TO authenticated USING (auth.uid() = physician_id);

-- No unique constraint on (physician_id, name), deliberately. The view creates
-- new templates called "Untitled letter" and a clinician may well have two
-- unnamed drafts open before renaming either; a constraint here would make the
-- second "New template" click fail with a database error. Import de-duplication
-- is handled in src/lib/letterTemplates.ts against name and body together,
-- which is what the starter templates actually collide on.
CREATE INDEX IF NOT EXISTS idx_letter_templates_physician
  ON public.letter_templates (physician_id, updated_at DESC);

DROP TRIGGER IF EXISTS update_letter_templates_updated_at ON public.letter_templates;
CREATE TRIGGER update_letter_templates_updated_at
  BEFORE UPDATE ON public.letter_templates
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Audited. 20260728190000 attached audit_phi_change() to fourteen PHI tables by
-- name, so a table added afterwards has to opt in explicitly or it is silently
-- uncovered.
--
-- Attached here because the body is free text a clinician may put patient
-- detail into, not because a template is inherently about a patient — the trail
-- covers the field that could carry PHI rather than asserting that it does. The
-- rows carry no patient_id, so audit_phi_change records them against the
-- clinician, the same way it handles saved_searches.
DROP TRIGGER IF EXISTS audit_letter_templates_changes ON public.letter_templates;
CREATE TRIGGER audit_letter_templates_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.letter_templates
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();
