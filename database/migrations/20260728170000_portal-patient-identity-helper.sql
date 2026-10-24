-- Establishes a single canonical way to resolve "which patient is this portal
-- user?", and fixes the patient portal's entry point.
--
-- Two problems this addresses:
--
-- 1. There was no RLS policy allowing a portal user to SELECT their own row in
--    public.patients. PatientPortal.tsx looks the patient up by email on load,
--    so that query returned zero rows and every real patient fell through to
--    "no access" — the portal could not work at all.
--
-- 2. The obvious fix (a policy matching patients.email against the caller's
--    auth email) reintroduces the ambiguity removed in the previous migration:
--    patients.email has no uniqueness constraint, so household members sharing
--    an email would match each other's records. It would also create RLS
--    recursion, because patient_portal_accounts' own policies reference
--    public.patients.
--
-- The helper below is SECURITY DEFINER, so it bypasses RLS on
-- patient_portal_accounts and terminates the cycle. It resolves through
-- patient_portal_accounts.email, which IS unique, and honours is_active.
-- This mirrors the existing private.has_role / private.is_practice_member
-- pattern already used in this schema.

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
    AND ppa.email = (SELECT email FROM auth.users WHERE id = auth.uid())
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION private.current_portal_patient_id() TO authenticated, service_role;

-- Let a portal user read their own demographic record (and only that one).
-- For a physician the helper returns NULL, so this policy adds nothing to
-- their existing access; policies are OR'd, so their own policies still apply.
DROP POLICY IF EXISTS "Patients can view their own patient record" ON public.patients;
CREATE POLICY "Patients can view their own patient record"
ON public.patients FOR SELECT
TO authenticated
USING (id = private.current_portal_patient_id());

-- Re-point the policies added in the previous migration at the helper. Same
-- access as before, but it removes the nested RLS evaluation on
-- patient_portal_accounts (now that public.patients has a policy referencing
-- it, that nesting would otherwise recurse) and leaves exactly one definition
-- of portal identity to maintain.

DROP POLICY IF EXISTS "Patients can view their own messages" ON public.portal_messages;
CREATE POLICY "Patients can view their own messages"
ON public.portal_messages FOR SELECT
TO authenticated
USING (patient_id = private.current_portal_patient_id());

DROP POLICY IF EXISTS "Patients can insert messages" ON public.portal_messages;
CREATE POLICY "Patients can insert messages"
ON public.portal_messages FOR INSERT
TO authenticated
WITH CHECK (
  sender_type = 'patient'
  AND patient_id = private.current_portal_patient_id()
);

DROP POLICY IF EXISTS "Patients can update their own messages (mark read)" ON public.portal_messages;
CREATE POLICY "Patients can update their own messages (mark read)"
ON public.portal_messages FOR UPDATE
TO authenticated
USING (patient_id = private.current_portal_patient_id());

DROP POLICY IF EXISTS "Patients can view their own payments" ON public.patient_payments;
CREATE POLICY "Patients can view their own payments"
ON public.patient_payments FOR SELECT
TO authenticated
USING (patient_id = private.current_portal_patient_id());

DROP POLICY IF EXISTS "Patients can make payments" ON public.patient_payments;
CREATE POLICY "Patients can make payments"
ON public.patient_payments FOR INSERT
TO authenticated
WITH CHECK (patient_id = private.current_portal_patient_id());

DROP POLICY IF EXISTS "Patients can view their own portal account" ON public.patient_portal_accounts;
CREATE POLICY "Patients can view their own portal account"
ON public.patient_portal_accounts FOR SELECT
TO authenticated
USING (patient_id = private.current_portal_patient_id());
