-- Fixes found by `npm run check:schema` after the prompt-pack merges.
--
-- 1. notification_unsubscribe_tokens had RLS enabled with no policy at all.
--    That is indistinguishable from an empty table for every authenticated
--    request, and the schema check calls it out by name. The public one-click
--    link reads the table through the service role (withoutActor), so the
--    patient flow was never broken, but a clinician could not see that a link
--    had been issued for their patient. A read-only policy, scoped the same way
--    as notification_optouts and notification_log, makes the table honest.
--
-- 2. ohip_remittances and ohip_remittance_lines were granted ALL to
--    service_role, which includes TRUNCATE. Row security does not apply to
--    TRUNCATE, so an ordinary API connection could have emptied the table and
--    its audit trail. These tables only ever need row-level DML.

BEGIN;

DROP POLICY IF EXISTS read_patient_unsubscribe_tokens ON public.notification_unsubscribe_tokens;
CREATE POLICY read_patient_unsubscribe_tokens ON public.notification_unsubscribe_tokens
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.patients p
       WHERE p.id = notification_unsubscribe_tokens.patient_id
         AND p.physician_id = auth.uid()
    )
  );

-- The policy is unreachable without the privilege to read the table.
GRANT SELECT ON public.notification_unsubscribe_tokens TO authenticated;

REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.ohip_remittances FROM service_role;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.ohip_remittance_lines FROM service_role;

COMMIT;
