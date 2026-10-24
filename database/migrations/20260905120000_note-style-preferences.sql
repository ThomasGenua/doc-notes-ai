-- How a clinician wants their notes written, on the profile rather than in the
-- browser.
--
-- The scribe already let a clinician choose a template and two languages, and
-- kept that choice in localStorage (src/hooks/useScribePreferences.tsx). That
-- was a defensible call for a room-level setting, but it is the wrong home for
-- house style: a physician who has spent an afternoon getting their notes to
-- read the way they write should not lose it by opening the second exam room's
-- workstation, and "persistent per clinician" is what was asked for.
--
-- These follow `default_pdf_template` — same table, same RLS, same audit
-- trigger, same reasoning. None of it is patient data; it is four facts about
-- prose.
--
-- Typed columns with CHECKs rather than one jsonb blob, so an unknown value is
-- refused by the database instead of arriving at the prompt builder. The
-- vocabularies are held equal to src/lib/noteStyle.ts by a unit test, the same
-- way the PDF template ids are.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS note_style_length text NOT NULL DEFAULT 'standard';

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS note_style_format text NOT NULL DEFAULT 'mixed';

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS note_style_organization text NOT NULL DEFAULT 'soap';

-- Headings, in the order the clinician wants them generated. Empty means "the
-- order the template or built-in shape defines", which is what every existing
-- profile means today.
--
-- Deliberately not a foreign key to anything: a template's headings are free
-- text inside a jsonb column, and a stored order that could not survive its
-- template being edited would be worse than one that reconciles on read.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS note_section_order text[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public.profiles.note_style_length IS
  'How much detail the scribe writes: brief, standard or detailed. Presentation only — never a reason to drop a clinical fact.';

COMMENT ON COLUMN public.profiles.note_style_format IS
  'Whether sections are written as bullets, as prose, or left mixed (the default, and what the model does unprompted).';

COMMENT ON COLUMN public.profiles.note_style_organization IS
  'Built-in section shape used when no note template is selected: soap or problem-oriented.';

COMMENT ON COLUMN public.profiles.note_section_order IS
  'Section headings in the clinician''s preferred order. Empty means the shape''s own order. Reconciled against the active shape on read.';

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_note_style_length_known;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_note_style_length_known
  CHECK (note_style_length IN ('brief', 'standard', 'detailed'));

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_note_style_format_known;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_note_style_format_known
  CHECK (note_style_format IN ('bullets', 'prose', 'mixed'));

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_note_style_organization_known;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_note_style_organization_known
  CHECK (note_style_organization IN ('soap', 'problem-oriented'));

-- Bounded for the same reason a template is: this list is rendered into a
-- prompt. MAX_SECTIONS is 20 on both sides of the wire.
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_note_section_order_bounded;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_note_section_order_bounded
  CHECK (
    array_length(note_section_order, 1) IS NULL
    OR array_length(note_section_order, 1) <= 20
  );
