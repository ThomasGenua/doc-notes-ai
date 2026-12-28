-- Reviewing a publication for one chart is independent of reading it in
-- the clinician's personal research inbox or considering it for another chart.
CREATE TABLE private.chart_evidence_reviews(
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  patient_id uuid NOT NULL,
  generation uuid NOT NULL,
  event_seq bigint NOT NULL REFERENCES private.research_watch_events(seq) ON DELETE CASCADE,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(patient_id,event_seq),
  FOREIGN KEY(patient_id,generation) REFERENCES private.patient_watches(patient_id,generation) ON DELETE CASCADE
);
CREATE INDEX chart_review_event ON private.chart_evidence_reviews(event_seq);
ALTER TABLE private.chart_evidence_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.chart_evidence_reviews FROM PUBLIC,anon,authenticated;
CREATE POLICY own_chart_evidence ON private.chart_evidence_reviews TO authenticated
 USING(physician_id=auth.uid() AND EXISTS(
   SELECT FROM private.patient_watches l JOIN private.research_watch_events e ON e.generation=l.generation
   JOIN public.patients p ON p.id=l.patient_id AND p.physician_id=l.physician_id
   WHERE l.physician_id=auth.uid() AND l.patient_id=chart_evidence_reviews.patient_id
     AND l.generation=chart_evidence_reviews.generation AND e.seq=chart_evidence_reviews.event_seq
     AND e.detected_at>=l.since AND p.archived_at IS NULL));
GRANT SELECT,INSERT ON private.chart_evidence_reviews TO authenticated;
