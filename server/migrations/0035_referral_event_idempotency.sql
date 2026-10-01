-- A route that records a report also stores the idempotency key on the event.
-- The status trigger must not insert a second event in that same transaction.
CREATE OR REPLACE FUNCTION public.referrals_log_manual_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF current_setting('app.skip_referral_event', true) = 'on' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status = 'sent' AND OLD.status IS DISTINCT FROM 'sent' THEN
    INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail)
    VALUES (NEW.id, NEW.physician_id, NEW.patient_id, 'manual_send_recorded', true, '{"source":"status"}'::jsonb);
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.report_received_at IS NOT NULL AND OLD.report_received_at IS NULL THEN
    INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail)
    VALUES (NEW.id, NEW.physician_id, NEW.patient_id, 'report_received', true, '{}'::jsonb);
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.acknowledged_at IS NOT NULL AND OLD.acknowledged_at IS NULL THEN
    INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail)
    VALUES (NEW.id, NEW.physician_id, NEW.patient_id, 'report_reviewed', true, '{}'::jsonb);
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.scheduled_date IS NOT NULL AND OLD.scheduled_date IS NULL THEN
    INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail)
    VALUES (NEW.id, NEW.physician_id, NEW.patient_id, 'appointment_booked', true, '{}'::jsonb);
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.recipient_confirmed_at IS NOT NULL AND OLD.recipient_confirmed_at IS NULL THEN
    INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail)
    VALUES (NEW.id, NEW.physician_id, NEW.patient_id, 'recipient_confirmed', true, '{}'::jsonb);
  END IF;
  RETURN NULL;
END;
$$;