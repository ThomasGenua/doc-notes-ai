-- Several patient-portal RLS policies matched the authenticated user's
-- email against patients.email, which has no uniqueness constraint. If two
-- patient records share an email (e.g. household members on a shared
-- family email, or a data-entry duplicate), a single authenticated portal
-- login would satisfy the EXISTS check for every patient row with that
-- email — exposing another patient's messages and payment records.
--
-- patient_portal_accounts.email is UNIQUE, so re-pointing these policies
-- through patient_portal_accounts (and requiring is_active = true, which
-- the old policies never checked) uniquely identifies the caller's own
-- patient_id and respects portal deactivation.

DROP POLICY IF EXISTS "Patients can view their own portal account" ON public.patient_portal_accounts;
CREATE POLICY "Patients can view their own portal account"
ON public.patient_portal_accounts FOR SELECT
USING (
  is_active = true
  AND email = (SELECT email FROM auth.users WHERE id = auth.uid())
);

DROP POLICY IF EXISTS "Patients can view their own messages" ON public.portal_messages;
CREATE POLICY "Patients can view their own messages"
ON public.portal_messages FOR SELECT
USING (
  EXISTS (
    SELECT 1 FROM public.patient_portal_accounts
    WHERE patient_portal_accounts.patient_id = portal_messages.patient_id
    AND patient_portal_accounts.is_active = true
    AND patient_portal_accounts.email = (SELECT email FROM auth.users WHERE id = auth.uid())
  )
);

DROP POLICY IF EXISTS "Patients can insert messages" ON public.portal_messages;
CREATE POLICY "Patients can insert messages"
ON public.portal_messages FOR INSERT
WITH CHECK (
  sender_type = 'patient' AND
  EXISTS (
    SELECT 1 FROM public.patient_portal_accounts
    WHERE patient_portal_accounts.patient_id = portal_messages.patient_id
    AND patient_portal_accounts.is_active = true
    AND patient_portal_accounts.email = (SELECT email FROM auth.users WHERE id = auth.uid())
  )
);

DROP POLICY IF EXISTS "Patients can update their own messages (mark read)" ON public.portal_messages;
CREATE POLICY "Patients can update their own messages (mark read)"
ON public.portal_messages FOR UPDATE
USING (
  EXISTS (
    SELECT 1 FROM public.patient_portal_accounts
    WHERE patient_portal_accounts.patient_id = portal_messages.patient_id
    AND patient_portal_accounts.is_active = true
    AND patient_portal_accounts.email = (SELECT email FROM auth.users WHERE id = auth.uid())
  )
);

DROP POLICY IF EXISTS "Patients can view their own payments" ON public.patient_payments;
CREATE POLICY "Patients can view their own payments"
ON public.patient_payments FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.patient_portal_accounts
    WHERE patient_portal_accounts.patient_id = patient_payments.patient_id
    AND patient_portal_accounts.is_active = true
    AND patient_portal_accounts.email = (SELECT email FROM auth.users WHERE id = auth.uid())
  )
);

DROP POLICY IF EXISTS "Patients can make payments" ON public.patient_payments;
CREATE POLICY "Patients can make payments"
ON public.patient_payments FOR INSERT
TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.patient_portal_accounts
    WHERE patient_portal_accounts.patient_id = patient_payments.patient_id
    AND patient_portal_accounts.is_active = true
    AND patient_portal_accounts.email = (SELECT email FROM auth.users WHERE id = auth.uid())
  )
);
