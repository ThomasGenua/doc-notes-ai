-- Optional assessment of a publication against one version of a chart decision.
ALTER TABLE private.chart_evidence_reviews
  ADD COLUMN decision_id uuid REFERENCES public.care_cases(id) ON DELETE CASCADE,
  ADD COLUMN decision_version integer,
  ADD COLUMN applicability text,
  ADD COLUMN limitations text,
  ADD COLUMN disposition text,
  ADD CONSTRAINT chart_evidence_assessment CHECK (
    (decision_id IS NULL AND decision_version IS NULL AND applicability IS NULL AND limitations IS NULL AND disposition IS NULL)
    OR (decision_id IS NOT NULL AND decision_version IS NOT NULL AND decision_version>0
        AND applicability IS NOT NULL AND length(applicability) BETWEEN 3 AND 1200
        AND limitations IS NOT NULL AND length(limitations) BETWEEN 3 AND 1200
        AND disposition IS NOT NULL AND disposition IN ('revisit','unchanged','uncertain'))
  );
CREATE TABLE private.clinical_correction_reviews (
 physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 addendum_id uuid NOT NULL REFERENCES public.note_addenda(id) ON DELETE CASCADE,
 category text NOT NULL CHECK(category IN ('letter','instructions','packet','handoff','referral','claim','partner')),
 artifact_id uuid NOT NULL,
 reviewed_at timestamptz NOT NULL DEFAULT now(),
 outcome text NOT NULL CHECK(outcome IN ('addressed','unaffected')),
 PRIMARY KEY(physician_id,addendum_id,category,artifact_id)
);
ALTER TABLE private.clinical_correction_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.clinical_correction_reviews FROM PUBLIC,anon,authenticated;
CREATE POLICY own_correction_review ON private.clinical_correction_reviews TO authenticated
 USING(physician_id=auth.uid() AND EXISTS(
  SELECT FROM public.patient_notes n JOIN public.note_addenda a ON a.note_id=n.id AND a.physician_id=n.physician_id
  JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=n.physician_id AND p.archived_at IS NULL
  WHERE n.physician_id=auth.uid() AND n.patient_id=clinical_correction_reviews.patient_id AND a.id=clinical_correction_reviews.addendum_id
 ));
GRANT SELECT, INSERT ON private.clinical_correction_reviews TO authenticated;
