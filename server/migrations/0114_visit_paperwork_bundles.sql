-- No patient data in preferences. Bundle outputs stay in private, unsigned visit tabs.
CREATE TABLE private.visit_bundle_defaults (
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  visit_type text NOT NULL CHECK (char_length(visit_type) BETWEEN 1 AND 60),
  kinds text[] NOT NULL CHECK (cardinality(kinds) BETWEEN 1 AND 3 AND kinds <@ ARRAY['gp_letter','patient_take_home','work_note']::text[]),
  version integer NOT NULL DEFAULT 1 CHECK(version > 0),
  PRIMARY KEY (physician_id, visit_type)
);
ALTER TABLE private.visit_bundle_defaults ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.visit_bundle_defaults FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON private.visit_bundle_defaults TO authenticated;
CREATE POLICY own_bundle_defaults ON private.visit_bundle_defaults TO authenticated
  USING (physician_id=auth.uid()) WITH CHECK (physician_id=auth.uid());
ALTER TABLE private.visit_document_drafts
  ADD COLUMN bundle_kind text CHECK (bundle_kind IN ('gp_letter','patient_take_home','work_note')),
  ADD COLUMN bundle_source_hash text CHECK (bundle_source_hash ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT bundle_source_pair CHECK ((bundle_kind IS NULL) = (bundle_source_hash IS NULL));
CREATE UNIQUE INDEX visit_bundle_one_kind ON private.visit_document_drafts(physician_id,note_id,bundle_kind) WHERE bundle_kind IS NOT NULL;
