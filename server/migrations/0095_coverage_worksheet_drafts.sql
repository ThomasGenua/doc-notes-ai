-- An explicit personal chart draft, not a submitted EAP case, clinical note or approval.
CREATE TABLE private.coverage_worksheet_drafts (
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  din text NOT NULL CHECK(din ~ '^[0-9]{8}$'), version integer NOT NULL CHECK(version>0),
  payload jsonb NOT NULL CHECK(octet_length(payload::text)<=320000),
  mutation_id uuid NOT NULL, request_hash text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(physician_id,patient_id,din)
);
ALTER TABLE private.coverage_worksheet_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.coverage_worksheet_drafts FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON private.coverage_worksheet_drafts TO authenticated;
CREATE POLICY own_coverage_draft ON private.coverage_worksheet_drafts TO authenticated
 USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid() AND EXISTS
  (SELECT 1 FROM public.patients p WHERE p.id=patient_id AND p.physician_id=auth.uid() AND p.archived_at IS NULL));
