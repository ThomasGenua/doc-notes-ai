-- Re-applies 20260730080000, which 20260821195648 silently undid.
--
-- private.current_portal_patient_id() is the portal's identity: every
-- portal policy compares patient_id to it. 20260730080000 changed it to read
-- the caller's email from public.users, with a comment explaining why — after
-- the standalone cutover, users are created in public.users only, so a lookup
-- through auth.users returns NULL and "every portal patient loses access to
-- their own record". Three weeks later 20260821195648 (a generated migration
-- whose real purpose was the portal_messages policies) re-created the
-- function from its pre-fix text, reading auth.users again.
--
-- Reproduced on a database built from empty by the migration runner: with
-- every migration applied, auth.users has no rows although the server has
-- created users, and a portal login whose patient_portal_accounts row is
-- active resolves to NULL — so its own bookings and messages are refused by
-- the very policies meant to admit them. The public.users → auth.users sync
-- trigger the bootstrap describes was never installed, and is not needed:
-- every FK to auth.users was repointed in 20260905130000 (check:schema
-- asserts none remain), so the helper reading public.users is the whole fix.
--
-- Body identical to 20260730080000. Anything that redefines this function
-- again must read public.users.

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

GRANT EXECUTE ON FUNCTION private.current_portal_patient_id() TO authenticated, service_role;
