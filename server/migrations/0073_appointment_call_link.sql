-- A video visit keeps the link the clinician pasted from their video platform.
--
-- The visit itself happens on the clinic's own platform (Zoom for Healthcare,
-- Teams, a provincial virtual-care service). The schedule keeps the link so
-- "Join call" opens it from the day's list. It is opened by a click, so only an
-- https link is kept: javascript:, data: and plain http have no business there.
-- 2048 characters is more than any meeting link and less than a pasted page.
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS call_link text;

ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_call_link_https;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_call_link_https
  CHECK (call_link IS NULL OR (call_link ~ '^https://[^[:space:]]+$' AND length(call_link) <= 2048));

-- A link set from the portal would be one a clinician's "Join call" opens,
-- chosen by whoever holds a portal session. The self-scheduling screen never
-- sends one, so the booking shape (20260916130000) now says so. Only the new
-- line differs; the API registry's portalBookingShape mirrors it.
DROP POLICY IF EXISTS "Patients can request their own appointments" ON public.appointments;
CREATE POLICY "Patients can request their own appointments"
ON public.appointments FOR INSERT TO authenticated
WITH CHECK (
  patient_id = private.current_portal_patient_id()
  AND physician_id = private.current_portal_physician_id()
  AND status = 'scheduled'
  AND overlap_override IS NOT TRUE
  AND duration_minutes BETWEEN 5 AND 60
  AND scheduled_at > now()
  AND call_link IS NULL
);
