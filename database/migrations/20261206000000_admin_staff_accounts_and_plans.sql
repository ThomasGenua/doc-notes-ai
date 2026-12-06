ALTER TABLE public.users
  DROP CONSTRAINT users_platform_role_check,
  DROP CONSTRAINT users_professional_verification_status_check,
  ADD CONSTRAINT users_platform_role_check
    CHECK (platform_role IN ('doctor', 'admin_staff', 'superadmin')),
  ADD CONSTRAINT users_professional_verification_status_check
    CHECK (professional_verification_status IN
      ('pending', 'verified', 'rejected', 'needs_more_information', 'suspended', 'not_required')
      AND (platform_role = 'admin_staff') = (professional_verification_status = 'not_required'));

-- The retired free row still has historical foreign keys.
ALTER TABLE public.gptdoc_plans DROP CONSTRAINT gptdoc_plans_key_check,
  ADD CONSTRAINT gptdoc_plans_key_check
    CHECK (key IN ('free', 'pro_monthly', 'pro_yearly', 'admin_monthly', 'admin_yearly'));

-- Both doctor intervals describe the same set of capabilities on the card.
UPDATE public.gptdoc_plans
   SET features = '["AI scribe", "Consultation recording and transcription", "Structured notes to review and finalize", "Consultation history", "Professional verification"]'::jsonb,
       updated_at = now()
 WHERE key IN ('pro_monthly', 'pro_yearly');

INSERT INTO public.gptdoc_plans
  (key, name, amount_cents, currency, billing_interval, monthly_note_limit, monthly_audio_minutes, features)
SELECT key, name, cents, 'cad', interval_name, NULL, NULL,
       '["Typed notes", "AI conversion to structured notes", "Schedule and check-in", "Notes management"]'::jsonb
  FROM (VALUES
    ('admin_monthly', 'Admin staff monthly', 5600, 'month'),
    ('admin_yearly', 'Admin staff annual', 56000, 'year')
  ) AS staff(key, name, cents, interval_name)
ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, amount_cents = EXCLUDED.amount_cents,
  currency = EXCLUDED.currency, billing_interval = EXCLUDED.billing_interval,
  monthly_note_limit = EXCLUDED.monthly_note_limit, monthly_audio_minutes = EXCLUDED.monthly_audio_minutes,
  features = EXCLUDED.features, is_active = true, updated_at = now();

COMMENT ON TABLE public.gptdoc_plans IS 'Individual Doctor and Admin staff subscriptions, billed monthly or annually in CAD.';

-- Signing includes approving a patient_notes row, including an insert that uses
-- its approved default. Co-signing and addenda can also arrive through SQL RPCs.
CREATE FUNCTION public.require_clinician_for_record_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- Retention jobs can purge audio from already signed historical notes.
  IF TG_TABLE_NAME = 'patient_notes' AND TG_OP = 'UPDATE' THEN
    IF NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.signed_at IS NOT DISTINCT FROM OLD.signed_at
       AND NEW.signed_by IS NOT DISTINCT FROM OLD.signed_by THEN
      RETURN NEW;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.users WHERE id = COALESCE(auth.uid(), NEW.physician_id)
             AND platform_role = 'admin_staff') THEN
    RAISE EXCEPTION 'This action requires a clinician account' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.require_clinician_for_record_write() FROM PUBLIC;

CREATE TRIGGER clinician_required_for_signature BEFORE INSERT OR UPDATE ON public.patient_notes
  FOR EACH ROW WHEN (NEW.status IN ('approved', 'rejected') OR NEW.signed_at IS NOT NULL OR NEW.signed_by IS NOT NULL)
  EXECUTE FUNCTION public.require_clinician_for_record_write();
CREATE TRIGGER clinician_required_for_cosignature BEFORE INSERT OR UPDATE ON public.note_cosignatures
  FOR EACH ROW EXECUTE FUNCTION public.require_clinician_for_record_write();
CREATE TRIGGER clinician_required_for_addendum BEFORE INSERT OR UPDATE ON public.note_addenda
  FOR EACH ROW EXECUTE FUNCTION public.require_clinician_for_record_write();
CREATE TRIGGER clinician_required_for_prescription BEFORE INSERT OR UPDATE ON public.prescriptions
  FOR EACH ROW EXECUTE FUNCTION public.require_clinician_for_record_write();
