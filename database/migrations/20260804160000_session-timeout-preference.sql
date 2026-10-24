-- Make the session timeout control in Security Settings do something.
--
-- The input existed and its Save button raised "Session timeout updated", but
-- nothing was written and nothing read it: useSessionTimeout was called with a
-- hardcoded 30 in Index.tsx. A clinician who shortened the timeout on a shared
-- workstation — the reason the control exists — got a confirmation and the
-- original behaviour.
--
-- NULL means the application default rather than "no timeout", so existing
-- rows keep behaving exactly as they do now.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS session_timeout_minutes integer;

COMMENT ON COLUMN public.profiles.session_timeout_minutes IS
  'Idle minutes before automatic logout. NULL uses the application default.';

-- Bounds match the control. Below five minutes the warning dialog has no room
-- to appear before the logout it is warning about; beyond two hours an idle
-- timeout stops being a meaningful protection on a shared machine.
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_session_timeout_range;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_session_timeout_range
  CHECK (
    session_timeout_minutes IS NULL
    OR (session_timeout_minutes BETWEEN 5 AND 120)
  );
