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

DROP POLICY IF EXISTS "Patients can view their own patient record" ON public.patients;
CREATE POLICY "Patients can view their own patient record"
ON public.patients FOR SELECT
TO authenticated
USING (id = private.current_portal_patient_id());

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