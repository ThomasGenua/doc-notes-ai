-- All delivery reservations and opt-outs stay private to the service. In particular
-- a browser writing an appointment_reminders row cannot choose a destination.
CREATE TABLE private.visit_mail_reservations (
 event_key text PRIMARY KEY,
 physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
 patient_id uuid NOT NULL REFERENCES public.patients ON DELETE CASCADE,
 reserved_at timestamptz NOT NULL DEFAULT now(),
 provider_id text
);
CREATE TABLE private.clinic_texts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
 physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
 actor_id uuid REFERENCES public.users ON DELETE SET NULL,
 patient_id uuid NOT NULL REFERENCES public.patients ON DELETE CASCADE,
 source_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('visit','opening','followup')),
 snapshot text NOT NULL,
 recipient_hash text NOT NULL,
 challenge text NOT NULL,
 consent_verified_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 provider_id text UNIQUE,
 inbound_id text UNIQUE,
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','unknown','accepted','acknowledged','change','callback','interested','declined','complete','stopped')),
 answered_at timestamptz,
 UNIQUE(practice_id,kind,source_id),
 UNIQUE(practice_id,recipient_hash,challenge)
);
CREATE INDEX text_recipient ON private.clinic_texts(practice_id,recipient_hash,consent_verified_at);
CREATE TABLE private.clinic_text_stops (
 practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
 recipient_hash text NOT NULL,
 PRIMARY KEY(practice_id,recipient_hash)
);
ALTER TABLE private.desk_requests ADD COLUMN assigned_to uuid REFERENCES public.users ON DELETE SET NULL,
 ADD COLUMN assigned_at timestamptz;
CREATE INDEX desk_assigned_open ON private.desk_requests(practice_id,assigned_to) WHERE handled_at IS NULL;
ALTER TABLE private.visit_mail_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.clinic_texts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.clinic_text_stops ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.visit_mail_reservations,private.clinic_texts,private.clinic_text_stops FROM PUBLIC,anon,authenticated;
