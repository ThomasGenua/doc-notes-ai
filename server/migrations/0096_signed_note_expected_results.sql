-- Source provenance, not an order. The result's review and contact lifecycle
-- remains in the existing expected-results register.
CREATE TABLE private.expected_note_links (
  expected_id uuid PRIMARY KEY REFERENCES public.expected_results(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  note_id uuid NOT NULL REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  requested_on date NOT NULL, test_key text NOT NULL,
  UNIQUE(physician_id,note_id,requested_on,test_key)
);
ALTER TABLE private.expected_note_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.expected_note_links FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON private.expected_note_links TO authenticated;
CREATE POLICY own_note_expectation ON private.expected_note_links TO authenticated USING(physician_id=auth.uid())
 WITH CHECK(physician_id=auth.uid() AND EXISTS(SELECT 1 FROM public.patient_notes n WHERE n.id=note_id AND n.patient_id=expected_note_links.patient_id AND n.physician_id=auth.uid() AND n.signed_at IS NOT NULL)
  AND EXISTS(SELECT 1 FROM public.expected_results r WHERE r.id=expected_id AND r.patient_id=expected_note_links.patient_id AND r.physician_id=auth.uid()));
