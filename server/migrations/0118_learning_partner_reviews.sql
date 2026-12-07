-- Append-only administrative records for the clinic's evidence-appraisal activity.
CREATE TABLE private.learning_partner_reviews (
  id uuid PRIMARY KEY,
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  country text NOT NULL CHECK (country IN ('CA','US','GB')),
  version integer NOT NULL CHECK (version > 0),
  recorded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  decision text NOT NULL CHECK (decision IN ('pending','approved','declined','withdrawn')),
  partner text NOT NULL CHECK (length(btrim(partner)) BETWEEN 1 AND 160),
  program text NOT NULL CHECK (length(btrim(program)) BETWEEN 1 AND 180),
  reference text NOT NULL CHECK (length(btrim(reference)) BETWEEN 1 AND 240),
  conditions text NOT NULL CHECK (length(btrim(conditions)) BETWEEN 1 AND 2000),
  starts_on date,
  ends_on date,
  request_hash text NOT NULL,
  CHECK ((decision='approved' AND starts_on IS NOT NULL AND ends_on >= starts_on AND ends_on IS NOT NULL)
      OR (decision <> 'approved' AND starts_on IS NULL AND ends_on IS NULL)),
  UNIQUE(practice_id,country,version)
);
ALTER TABLE private.learning_partner_reviews ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON private.learning_partner_reviews TO authenticated;
CREATE POLICY read_clinic_learning_decisions ON private.learning_partner_reviews
FOR SELECT TO authenticated USING (EXISTS (
  SELECT 1 FROM public.practice_members m WHERE m.practice_id=learning_partner_reviews.practice_id
    AND m.user_id=auth.uid() AND m.is_active AND m.role IN ('owner','admin','provider')
));
CREATE POLICY record_clinic_learning_decisions ON private.learning_partner_reviews
FOR INSERT TO authenticated WITH CHECK (recorded_by=auth.uid() AND EXISTS (
  SELECT 1 FROM public.practice_members m JOIN public.practices p ON p.id=m.practice_id
   WHERE p.id=learning_partner_reviews.practice_id AND p.country=learning_partner_reviews.country
     AND m.user_id=auth.uid() AND m.is_active AND m.role IN ('owner','admin')
));
