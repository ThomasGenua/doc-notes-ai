-- Consent to send a patient's encounter (audio, transcript, derived note)
-- to an AI processor. Opening a chart is not that consent.
--
-- Written through the ordinary patients UPDATE path so RLS and the PHI
-- audit trigger apply. The scribe records a timestamp when the clinician
-- confirms they obtained it; the API refuses transcribe / voice-to-note /
-- refine / diarize for a named patient until this is set.
--
-- kind is the notice they agreed to, so a later change of gateway (Canada
-- vs cross-border) is visible on the row rather than inferred.

ALTER TABLE public.patients
  ADD COLUMN ai_processing_consented_at timestamptz,
  ADD COLUMN ai_processing_consent_kind text;

ALTER TABLE public.patients
  ADD CONSTRAINT patients_ai_processing_consent_kind_check
  CHECK (
    ai_processing_consent_kind IS NULL
    OR ai_processing_consent_kind IN ('in-canada', 'cross-border')
  );

COMMENT ON COLUMN public.patients.ai_processing_consented_at IS
  'When the clinician recorded the patient''s consent to AI processing of their encounter.';
COMMENT ON COLUMN public.patients.ai_processing_consent_kind IS
  'Which notice was agreed: in-canada (inference stays in Canada) or cross-border.';
