-- PDF template default and favourites, on the profile rather than in the browser.
--
-- PdfTemplateLibraryView saved both to localStorage and reported them saved.
-- They followed the workstation, not the clinician: a second computer, a
-- cleared cache, or a colleague on a shared machine all saw the factory
-- default. The note-export picker never read them at all.
--
-- These are not patient data. They belong on `profiles` because that is where
-- the other per-clinician preferences already live (session timeout, recording
-- retention), under the same RLS and the same audit trigger.
--
-- The seven ids match `CLINICAL_PDF_TEMPLATES` in src/utils/pdfGenerator.ts.
-- A test holds the two lists equal so a new format cannot land in the picker
-- without a matching CHECK.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS default_pdf_template text NOT NULL DEFAULT 'clinical-summary';

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS favorite_pdf_templates text[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public.profiles.default_pdf_template IS
  'Clinical PDF format used as the clinician''s default export. One of the seven built-in template ids.';

COMMENT ON COLUMN public.profiles.favorite_pdf_templates IS
  'Subset of built-in clinical PDF template ids marked as favourites.';

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_default_pdf_template_known;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_default_pdf_template_known
  CHECK (
    default_pdf_template IN (
      'clinical-summary',
      'soap-note',
      'patient-summary',
      'referral-letter',
      'work-school-note',
      'medication-plan',
      'after-visit-summary'
    )
  );

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_favorite_pdf_templates_known;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_favorite_pdf_templates_known
  CHECK (
    favorite_pdf_templates <@ ARRAY[
      'clinical-summary',
      'soap-note',
      'patient-summary',
      'referral-letter',
      'work-school-note',
      'medication-plan',
      'after-visit-summary'
    ]::text[]
  );
