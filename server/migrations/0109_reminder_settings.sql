-- Reminder policy that a scheduled job actually reads, an auditable record of
-- what it sent, and a one-click way for a patient to stop receiving it.
--
-- Before this, ReminderSettingsView wrote to localStorage and no job read it.
-- A clinician could enable every reminder, see a success toast, and no patient
-- would ever be contacted. The tables below make the screen's claim true, and
-- keep it true in the one direction that matters most: a patient who says stop
-- is honoured without a login and without an operator in the loop.
--
-- Content rules are enforced in server/src/notifications/messages.ts, not here:
-- an email carries no diagnosis, visit reason, provider name, patient name or
-- appointment time. The database only records that a message of a named kind
-- went out. notification_log therefore has no body column — there is nowhere
-- for clinical text to be retained by accident.
--
-- One row per physician/practice. The job de-duplicates to one enabled row per
-- physician so a clinician who belongs to two practices is not emailed twice
-- for the same appointment. A practice that has never saved settings has no
-- row, and therefore receives nothing.

CREATE TABLE IF NOT EXISTS public.reminder_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  -- Bounded deliberately. A reminder a week ahead and one two hours ahead are
  -- both useful; one 400 hours ahead is a scheduling mistake that would email
  -- a patient about an appointment that is not in the calendar yet.
  visit_reminder_hours_before integer NOT NULL DEFAULT 48
    CHECK (visit_reminder_hours_before BETWEEN 24 AND 168),
  portal_message_nudge boolean NOT NULL DEFAULT false,
  follow_up_nudge boolean NOT NULL DEFAULT false,
  -- Only email exists. SMS was on the old screen and never sent; keeping a
  -- channel value for it would let a saved setting claim a channel this
  -- deployment cannot deliver.
  channel text NOT NULL DEFAULT 'email' CHECK (channel IN ('email')),
  -- Off by default: the clinic name is not clinical detail, but naming the
  -- clinic in a patient's inbox is a disclosure decision the practice makes.
  include_clinic_name boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (physician_id, practice_id)
);

COMMENT ON TABLE public.reminder_settings IS
  'Per-physician reminder policy read by the reminder-notifications job. A practice with no row, or enabled=false, receives no reminder email.';

ALTER TABLE public.reminder_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS own_reminder_settings ON public.reminder_settings;
CREATE POLICY own_reminder_settings ON public.reminder_settings
  FOR ALL TO authenticated
  USING (physician_id = auth.uid())
  WITH CHECK (
    physician_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.practice_members pm
       WHERE pm.practice_id = reminder_settings.practice_id
         AND pm.user_id = auth.uid()
         AND pm.is_active
    )
  );

REVOKE ALL ON public.reminder_settings FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.reminder_settings TO authenticated, service_role;

-- The hourly job reads private.visit_booking_requests through the admin pool.
-- Table access was granted in 0094; schema resolution is granted here so a
-- deployment whose DATABASE_ADMIN_URL is the service role can read it too. The
-- table's own grants still decide what that role may do.
GRANT USAGE ON SCHEMA private TO service_role;

-- ---------------------------------------------------------------------------
-- Opt-out
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.notification_optouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email')),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Where the opt-out came from. A link is the patient's own act; 'staff' is a
  -- clinician or receptionist recording a request made in person or by phone;
  -- 'api' is an operator correction. Keeping them apart is what lets a clinic
  -- answer "did the patient ask for this, or did we decide for them?".
  source text NOT NULL CHECK (source IN ('unsubscribe-link', 'staff', 'api')),
  UNIQUE (patient_id, channel)
);

COMMENT ON TABLE public.notification_optouts IS
  'Channels this patient has asked not to be contacted on. Checked before every reminder email. No clinical content.';

ALTER TABLE public.notification_optouts ENABLE ROW LEVEL SECURITY;

-- The owning clinician can see that their patient opted out. They cannot
-- create or remove one through the API: the patient's link is the write path,
-- and an operator correction is a no-actor action on the admin pool.
DROP POLICY IF EXISTS read_patient_optouts ON public.notification_optouts;
CREATE POLICY read_patient_optouts ON public.notification_optouts
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.patients p
       WHERE p.id = notification_optouts.patient_id
         AND p.physician_id = auth.uid()
    )
  );

REVOKE ALL ON public.notification_optouts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.notification_optouts TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.notification_optouts TO service_role;

-- ---------------------------------------------------------------------------
-- Unsubscribe tokens
-- ---------------------------------------------------------------------------

-- The link carries a random token id, never a patient id. This table is what
-- turns that opaque id back into a patient at the moment the link is opened.
-- Storing the digest of a random 128-bit id is not necessary here because the
-- id is not a password and reveals nothing without the HMAC check; the HMAC
-- still has to match and the row still has to be unexpired and unused.
CREATE TABLE IF NOT EXISTS public.notification_unsubscribe_tokens (
  token_id text PRIMARY KEY CHECK (token_id ~ '^[A-Za-z0-9_-]{20,64}$'),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz
);

COMMENT ON TABLE public.notification_unsubscribe_tokens IS
  'One-click unsubscribe links issued by the reminder job. The URL carries only an opaque token id; the patient identity stays in the database. Expired and already-used tokens are refused.';

CREATE INDEX IF NOT EXISTS notification_unsubscribe_tokens_expiry
  ON public.notification_unsubscribe_tokens (expires_at);

ALTER TABLE public.notification_unsubscribe_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.notification_unsubscribe_tokens FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.notification_unsubscribe_tokens TO service_role;

-- ---------------------------------------------------------------------------
-- Delivery log
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.notification_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('visit-reminder', 'portal-message', 'follow-up')),
  channel text NOT NULL CHECK (channel IN ('email')),
  sent_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK (status IN ('sent', 'failed', 'suppressed')),
  -- The provider's id for the message, when it gave one. Null for a suppressed
  -- or failed attempt. Never the message body: this table has no body column.
  provider_message_id text,
  -- The event this email was about, for kinds where one send per event is the
  -- rule (an appointment). Portal and follow-up nudges are rate-limited by
  -- time instead, and carry a key for diagnosis only.
  event_key text
);

COMMENT ON TABLE public.notification_log IS
  'What the reminder job tried to send. Records the kind, channel, time, outcome and provider id. Deliberately has no subject or body: no clinical text or patient name is retained here.';

CREATE INDEX IF NOT EXISTS notification_log_patient_kind_sent
  ON public.notification_log (patient_id, kind, sent_at DESC)
  WHERE status = 'sent';

-- At most one delivered appointment reminder per appointment, enforced by the
-- database rather than by the job remembering. A failed attempt is not a
-- delivery, so it does not block the retry at the next hourly run.
CREATE UNIQUE INDEX IF NOT EXISTS notification_log_one_visit_reminder
  ON public.notification_log (patient_id, kind, event_key)
  WHERE kind = 'visit-reminder' AND status = 'sent' AND event_key IS NOT NULL;

ALTER TABLE public.notification_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS read_own_notification_log ON public.notification_log;
CREATE POLICY read_own_notification_log ON public.notification_log
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.patients p
       WHERE p.id = notification_log.patient_id
         AND p.physician_id = auth.uid()
    )
  );

REVOKE ALL ON public.notification_log FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.notification_log TO authenticated;
GRANT SELECT, INSERT ON public.notification_log TO service_role;
