-- Application routes insert referral events as the clinician. The manual-status
-- trigger is security definer and does not need this; /clinical and /fax do.
CREATE POLICY insert_own_referral_events ON public.referral_events
  FOR INSERT TO authenticated
  WITH CHECK (physician_id = auth.uid());
