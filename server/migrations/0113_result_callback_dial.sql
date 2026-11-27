-- A clinician result call uses the same explicitly configured, non-recording
-- handset bridge as the front desk, but never borrows a booking or staff grant.
ALTER TABLE private.clinic_dial_attempts ALTER COLUMN request_id DROP NOT NULL;
ALTER TABLE private.clinic_dial_attempts ADD COLUMN result_id uuid REFERENCES public.result_followthrough(id) ON DELETE CASCADE;
ALTER TABLE private.clinic_dial_attempts ADD CONSTRAINT clinic_dial_one_source CHECK (num_nonnulls(request_id,result_id)=1);
CREATE INDEX clinic_dial_result_idx ON private.clinic_dial_attempts(result_id,requested_at DESC) WHERE result_id IS NOT NULL;
CREATE POLICY clinician_result_dial_history ON private.clinic_dial_attempts FOR SELECT TO authenticated
USING(actor_id=auth.uid() AND EXISTS(SELECT 1 FROM public.result_followthrough r WHERE r.id=result_id AND r.physician_id=auth.uid()));
