-- Clinical text remains on the original chart. A clinician's rating refers to
-- the exact pair of drafts reviewed, not a model-generated error label.
CREATE TABLE private.documentation_ratings (
  note_id uuid PRIMARY KEY REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  reviewed_hash text NOT NULL,
  omission boolean NOT NULL,
  directions boolean NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  reviewed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.documentation_ratings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.documentation_ratings FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON private.documentation_ratings TO authenticated;
CREATE POLICY owned_documentation_ratings ON private.documentation_ratings TO authenticated
 USING (physician_id=auth.uid() AND EXISTS (
 SELECT 1 FROM public.patient_notes n WHERE n.id=note_id AND n.physician_id=auth.uid() AND n.signed_at IS NOT NULL));
