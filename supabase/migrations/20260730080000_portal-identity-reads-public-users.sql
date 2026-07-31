-- Fixes a real gap found only by running the full migration history against
-- a live database and exercising it end to end: private.current_portal_patient_id()
-- resolves the caller's email via
--   (SELECT email FROM auth.users WHERE id = auth.uid())
-- which is correct today, while GoTrue remains the writer and
-- 20260729120000_decouple_from_supabase_auth.sql's sync trigger keeps
-- public.users mirroring it — but breaks the moment that trigger is dropped at
-- cutover (see that migration's own closing comment and
-- docs/migration-to-standalone-postgres.md, phase 4). After cutover, a user
-- created directly in public.users by the standalone server has no
-- corresponding auth.users row, so this lookup returns NULL and every portal
-- patient loses access to their own record — not a hypothetical, reproduced
-- directly: inserting a user only into public.users and calling the function
-- returns NULL where it should return a patient_id.
--
-- public.users is mirrored from auth.users today and becomes authoritative
-- after cutover, so pointing this function at it is correct in both states —
-- exactly what phase 1 was meant to enable, and the one place in the schema
-- that had not yet been moved onto it.
--
-- This was the only function in public/private referencing auth.users
-- directly (verified against the live policy and function catalogs, not
-- assumed) — the RLS-ambiguity fixes earlier in this project had already
-- centralized every portal-identity policy through this one helper, which is
-- what makes this a one-function fix rather than a sweep.

CREATE OR REPLACE FUNCTION private.current_portal_patient_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT ppa.patient_id
  FROM public.patient_portal_accounts ppa
  WHERE ppa.is_active = true
    AND ppa.email = (SELECT email FROM public.users WHERE id = auth.uid())
  LIMIT 1;
$$;
