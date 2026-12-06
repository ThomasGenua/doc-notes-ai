-- A grant for the US provider notice must never authorize a legacy gateway after a country change.
ALTER TABLE public.patient_ai_consent_events
  DROP CONSTRAINT patient_ai_consent_events_consent_kind_check,
  ADD CONSTRAINT patient_ai_consent_events_consent_kind_check
    CHECK (consent_kind IN ('in-canada', 'cross-border', 'us-practice'));
ALTER TABLE public.patients
  DROP CONSTRAINT patients_ai_processing_consent_kind_check,
  ADD CONSTRAINT patients_ai_processing_consent_kind_check
    CHECK (ai_processing_consent_kind IN ('in-canada', 'cross-border', 'us-practice'));
COMMENT ON COLUMN public.patients.ai_processing_consent_kind IS
  'Current notice category. US grants additionally bind the versioned provider notice in the consent event.';
