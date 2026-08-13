-- Note templates that shape what the AI writes, and a language for the note.
--
-- Two gaps, both in the scribe rather than the chart.
--
-- 1. note_templates held four columns of boilerplate — subjective, objective,
--    assessment, plan — which the editor pasted into the textarea for a
--    clinician to type over. The scribe never read them. It produced a SOAP
--    note because the prompt said SOAP and the parser looked for SOAP, so a
--    physiotherapist, a psychiatrist and a surgeon all got the same four
--    headings whatever template they had selected.
--
--    `sections` lets a template carry an ordered list of headings instead:
--      [{ "heading": "Impression",
--         "instruction": "Include a differential",
--         "role": "assessment" }, ...]
--
--    `role` is optional and exists because the rest of the app reads
--    structured fields off a note — billing reads the assessment, the AVS
--    reads the plan. A tagged section feeds those; an untagged one is kept in
--    full but claims nothing, which is better than guessing that "Impression"
--    means assessment and mis-filing it onto a claim.
--
--    Null means "this is a fill-in template", which is every row that exists
--    today. Those keep working exactly as they did.
--
-- 2. Nothing recorded what language anything was in. Transcription was sent
--    with no hint and the note prompt was English-only, so a consultation held
--    in French came back as an English note or as a mixture. The two are
--    stored separately because they are different questions: a clinician in
--    Montreal may take a history in Arabic and still need the chart in French.
--
-- Storing the languages on the note rather than only as a preference is what
-- makes a note reviewable later — a reader who cannot tell which language the
-- encounter was conducted in cannot judge the note against its transcript.

ALTER TABLE public.note_templates
  ADD COLUMN IF NOT EXISTS sections jsonb;

COMMENT ON COLUMN public.note_templates.sections IS
  'Ordered [{heading, instruction?, role?}] driving AI generation. Null = a fill-in template, which only pre-fills the editor.';

ALTER TABLE public.patient_notes
  ADD COLUMN IF NOT EXISTS sections jsonb,
  ADD COLUMN IF NOT EXISTS template_name text,
  ADD COLUMN IF NOT EXISTS encounter_language text,
  ADD COLUMN IF NOT EXISTS note_language text;

COMMENT ON COLUMN public.patient_notes.sections IS
  'Ordered [{heading, text}] as generated. The full note also stays in notes; this is the structured form for a non-SOAP template.';

COMMENT ON COLUMN public.patient_notes.template_name IS
  'Name of the template used, for provenance. Deliberately not a foreign key: renaming or deleting a template must not alter or orphan a signed note.';

COMMENT ON COLUMN public.patient_notes.encounter_language IS
  'ISO-639-1 (or -3 for yue/haw) code of the language spoken, when the clinician declared it. Null = detected by the model.';

COMMENT ON COLUMN public.patient_notes.note_language IS
  'Language the note text is written in, which need not match encounter_language.';

-- Rejects a malformed sections array at the boundary rather than letting the
-- reader discover it. Both columns are written by the client, and a jsonb
-- column will accept any shape at all — a string, a number, an object — which
-- would then read back as a note with no sections and no error anywhere.
--
-- Deliberately shallow: it checks the shape, not the contents. Heading
-- uniqueness and length are enforced in the API (server/src/ai/sections.ts),
-- where the message can name the offending heading.
--
-- IS DISTINCT FROM, not <>. A missing key makes `element -> 'heading'` SQL NULL,
-- `jsonb_typeof(NULL)` NULL, and `NULL <> 'string'` NULL rather than true — so
-- with <> the row fails to match the WHERE, NOT EXISTS stays true, and
-- [{"instruction":"x"}] is accepted by a constraint written to reject it. That
-- is the exact shape of a check that reads as protection and enforces nothing.
CREATE OR REPLACE FUNCTION public.is_section_array(value jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT value IS NULL
      OR (
        jsonb_typeof(value) = 'array'
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(value) AS element
          WHERE jsonb_typeof(element) IS DISTINCT FROM 'object'
             OR jsonb_typeof(element -> 'heading') IS DISTINCT FROM 'string'
             OR length(element ->> 'heading') = 0
        )
      );
$$;

ALTER TABLE public.note_templates
  DROP CONSTRAINT IF EXISTS note_templates_sections_shape;
ALTER TABLE public.note_templates
  ADD CONSTRAINT note_templates_sections_shape CHECK (public.is_section_array(sections));

ALTER TABLE public.patient_notes
  DROP CONSTRAINT IF EXISTS patient_notes_sections_shape;
ALTER TABLE public.patient_notes
  ADD CONSTRAINT patient_notes_sections_shape CHECK (public.is_section_array(sections));
