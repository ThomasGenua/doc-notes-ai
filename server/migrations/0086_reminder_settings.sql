-- Appointment reminder settings, persisted per clinician.
--
-- The Reminder Settings screen used to write these to localStorage, where no
-- reminder job could ever read them and a second workstation showed the
-- defaults. This table is the server-side home a future reminder cron will
-- read. Written only through GET/POST /clinical/reminder-settings (see
-- server/src/clinical/reminders.ts); like physician_documentation_preferences
-- it is served by a dedicated route, not the data API, so it is not in
-- src/lib/api/database.types.ts.
CREATE TABLE public.physician_reminder_settings (
  physician_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  sms_enabled boolean NOT NULL DEFAULT true,
  email_enabled boolean NOT NULL DEFAULT true,
  timing text[] NOT NULL DEFAULT ARRAY['24h','2h'],
  sms_template text NOT NULL DEFAULT 'Hi {patient_name}, this is a reminder of your appointment with {provider_name} on {date} at {time}. Reply CONFIRM to confirm or call us to reschedule.',
  email_subject text NOT NULL DEFAULT 'Appointment Reminder - {date}',
  email_template text NOT NULL DEFAULT 'Dear {patient_name}, this is a friendly reminder of your upcoming appointment on {date} at {time} with {provider_name}. Please arrive 15 minutes early. To reschedule, call {practice_phone}. Best regards, {practice_name}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.physician_reminder_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY own_reminder_settings ON public.physician_reminder_settings
  FOR ALL TO authenticated
  USING (physician_id = auth.uid())
  WITH CHECK (physician_id = auth.uid());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.physician_reminder_settings TO authenticated, service_role;
