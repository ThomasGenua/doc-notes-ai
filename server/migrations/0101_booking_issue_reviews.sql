-- Attendance is an appointment fact. This separate, append-only clinician
-- attestation can be withdrawn without rewriting history or changing the visit.
CREATE TABLE private.booking_issue_reviews (
  request_id uuid NOT NULL,
  booking_revision integer NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  addressed boolean NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id,booking_revision,sequence),
  FOREIGN KEY (request_id,booking_revision) REFERENCES private.visit_booking_links(request_id,revision) ON DELETE CASCADE
);
ALTER TABLE private.booking_issue_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.booking_issue_reviews FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON private.booking_issue_reviews TO authenticated;
GRANT SELECT ON private.booking_issue_reviews TO service_role;
CREATE POLICY read_own_issue_review ON private.booking_issue_reviews FOR SELECT TO authenticated
  USING (actor_id=auth.uid() AND EXISTS (SELECT 1 FROM private.visit_booking_requests r
    WHERE r.id=request_id AND r.physician_id=auth.uid()));
CREATE POLICY record_own_issue_review ON private.booking_issue_reviews FOR INSERT TO authenticated
  WITH CHECK (actor_id=auth.uid() AND EXISTS (
    SELECT 1 FROM private.visit_booking_requests r
    JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id AND p.archived_at IS NULL
    JOIN private.visit_booking_links l ON l.request_id=r.id AND l.revision=booking_issue_reviews.booking_revision
    JOIN public.appointments a ON a.id=l.appointment_id AND a.patient_id=r.patient_id AND a.physician_id=r.physician_id
    WHERE r.id=booking_issue_reviews.request_id AND r.physician_id=auth.uid() AND r.withdrawn_at IS NULL
      AND a.status='completed' AND NOT EXISTS (SELECT 1 FROM private.visit_booking_links newer
        WHERE newer.request_id=r.id AND newer.revision>l.revision)));
