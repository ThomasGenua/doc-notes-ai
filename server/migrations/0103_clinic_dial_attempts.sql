CREATE TABLE private.clinic_dial_attempts(
 id uuid PRIMARY KEY, request_id uuid NOT NULL REFERENCES private.visit_booking_requests(id) ON DELETE CASCADE,
 actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE, revision integer NOT NULL,
 contact_hash text NOT NULL, state text NOT NULL DEFAULT 'reserved'
 CHECK(state IN ('reserved','desk_requested','bridge_requested','unknown','failed')),
 provider_sid text, requested_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX clinic_dial_request_idx ON private.clinic_dial_attempts(request_id,requested_at DESC);
ALTER TABLE private.clinic_dial_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.clinic_dial_attempts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON private.clinic_dial_attempts TO authenticated,service_role;
CREATE POLICY physician_dial_history ON private.clinic_dial_attempts FOR SELECT TO authenticated
USING(EXISTS(SELECT 1 FROM private.visit_booking_requests r WHERE r.id=request_id AND r.physician_id=auth.uid()));
