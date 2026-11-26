-- A review is the clinician's disposition of an exact line of a signed note,
-- never a clinical order or a claim that an external action took place.
CREATE TABLE private.promise_reviews (
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  note_id uuid NOT NULL REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  version integer NOT NULL, promise_key text NOT NULL,
  decision text NOT NULL CHECK(decision IN ('create','link','elsewhere','dismiss')),
  task_id uuid REFERENCES public.tasks(id) ON DELETE SET NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(physician_id,note_id,version,promise_key)
);
ALTER TABLE private.promise_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.promise_reviews FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON private.promise_reviews TO authenticated;
GRANT SELECT ON private.promise_reviews TO service_role;
CREATE POLICY own_promise_reviews ON private.promise_reviews TO authenticated
 USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid() AND EXISTS(
   SELECT 1 FROM public.patient_notes n WHERE n.id=note_id AND n.patient_id=promise_reviews.patient_id
    AND n.physician_id=auth.uid() AND n.signed_at IS NOT NULL AND n.version=promise_reviews.version));
CREATE INDEX promise_signed_day_idx ON public.patient_notes(physician_id,signed_at,id) WHERE signed_at IS NOT NULL;
