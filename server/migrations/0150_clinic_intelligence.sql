-- Opt-in, staff-initiated appointment reminders. An ambiguous carrier
-- result keeps the reservation. An appointment is never dialled twice.
CREATE TABLE private.automated_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  actor_id uuid REFERENCES public.users ON DELETE SET NULL,
  appointment_id uuid NOT NULL UNIQUE REFERENCES public.appointments ON DELETE CASCADE,
  contact_hash text NOT NULL,
  consent_verified_at timestamptz NOT NULL DEFAULT now(),
  provider_sid text UNIQUE,
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','requested','unknown','acknowledged','callback','stopped')),
  responded_at timestamptz
);
ALTER TABLE private.automated_calls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.automated_calls FROM PUBLIC,anon,authenticated;

-- Keep a suppression even if the original booking or chart goes away.
CREATE TABLE private.automated_call_stops (
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  phone text NOT NULL,
  PRIMARY KEY(practice_id,phone)
);
ALTER TABLE private.automated_call_stops ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.automated_call_stops FROM PUBLIC,anon,authenticated;

-- Separate from financial and monthly activity reporting. A new membership
-- requires a new opt-in.
CREATE TABLE private.huddle_sharing (
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  joined_at timestamptz NOT NULL,
  PRIMARY KEY(practice_id,physician_id)
);
ALTER TABLE private.huddle_sharing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.huddle_sharing FROM PUBLIC,anon,authenticated;
