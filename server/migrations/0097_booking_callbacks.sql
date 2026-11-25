-- Append-only staff attestations. A callback is never an appointment or a clinical action.
CREATE TABLE private.booking_callbacks (
  request_id uuid NOT NULL REFERENCES private.visit_booking_requests(id) ON DELETE CASCADE,
  sequence int NOT NULL CHECK (sequence > 0),
  booking_revision int NOT NULL CHECK (booking_revision >= 0),
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  actor_name text NOT NULL,
  called_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL CHECK (outcome IN ('no_answer','voicemail','callback_requested','declined')),
  next_day date, owner_id uuid REFERENCES public.users(id) ON DELETE SET NULL, owner_name text,
  mutation_id uuid NOT NULL, fingerprint text NOT NULL,
  PRIMARY KEY (request_id,sequence), UNIQUE (request_id,mutation_id),
  CHECK ((outcome='declined' AND next_day IS NULL AND owner_name IS NULL AND owner_id IS NULL)
      OR (outcome<>'declined' AND next_day IS NOT NULL AND owner_name IS NOT NULL))
);
ALTER TABLE private.booking_callbacks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.booking_callbacks FROM PUBLIC,anon,authenticated;
GRANT SELECT ON private.booking_callbacks TO authenticated;
GRANT SELECT,INSERT ON private.booking_callbacks TO service_role;
CREATE POLICY clinician_read_callbacks ON private.booking_callbacks FOR SELECT TO authenticated
 USING(EXISTS(SELECT 1 FROM private.visit_booking_requests r WHERE r.id=request_id AND r.physician_id=auth.uid()));
