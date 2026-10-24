ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS calendar_color text NOT NULL DEFAULT '#0f9f95';

ALTER TABLE public.appointments
  DROP CONSTRAINT IF EXISTS appointments_calendar_color_check;

ALTER TABLE public.appointments
  ADD CONSTRAINT appointments_calendar_color_check
  CHECK (calendar_color IN (
    '#0f9f95',
    '#2563eb',
    '#7c3aed',
    '#d97706',
    '#dc2626',
    '#475569'
  ));

COMMENT ON COLUMN public.appointments.calendar_color IS
  'User-selected colour used to display the appointment in GPTDoc calendars.';
