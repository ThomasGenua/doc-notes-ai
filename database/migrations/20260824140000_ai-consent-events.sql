-- An append-only record of consent to AI processing.
--
-- The two columns on patients were only a mutable current-state cache. They
-- could not answer who recorded the consent, which exact notice was used, or
-- whether a patient later withdrew it. Worse, clearing the checkbox never
-- cleared those columns, so the API still treated the consent as active.
--
-- Events are the legal/audit record. The patients columns remain as a derived
-- cache for backwards compatibility, updated atomically by the server in the
-- same transaction as each event. AI calls resolve the latest event, not the
-- cache.

CREATE TABLE public.patient_ai_consent_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Not a foreign key: account deletion must not erase or be blocked by the
  -- consent history. The UUID remains a pseudonymous audit correlation key.
  physician_id uuid NOT NULL,
  -- Deliberately not a foreign key. A patient record deletion must not erase
  -- the evidence that processing was granted or withdrawn.
  patient_id uuid NOT NULL,
  recorded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('granted', 'withdrawn')),
  consent_kind text CHECK (
    consent_kind IS NULL OR consent_kind IN ('in-canada', 'cross-border')
  ),
  notice_version text NOT NULL,
  notice_text text NOT NULL,
  gateway_host text,
  boundary_acknowledged boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'clinician-attestation'
    CHECK (source IN ('clinician-attestation', 'legacy-patient-column')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (action = 'granted' AND consent_kind IS NOT NULL)
    OR (action = 'withdrawn' AND consent_kind IS NULL)
  )
);

COMMENT ON TABLE public.patient_ai_consent_events IS
  'Append-only clinician attestations that a patient granted or withdrew consent for encounter AI processing.';
COMMENT ON COLUMN public.patient_ai_consent_events.notice_text IS
  'Exact disclosure shown when the event was recorded; contains no patient-entered text.';

GRANT SELECT, INSERT ON public.patient_ai_consent_events TO authenticated;
GRANT ALL ON public.patient_ai_consent_events TO service_role;

ALTER TABLE public.patient_ai_consent_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their patient AI consent events"
  ON public.patient_ai_consent_events FOR SELECT
  TO authenticated
  USING (physician_id = auth.uid());

CREATE POLICY "Physicians can append patient AI consent events"
  ON public.patient_ai_consent_events FOR INSERT
  TO authenticated
  WITH CHECK (
    physician_id = auth.uid()
    AND recorded_by = auth.uid()
    AND EXISTS (
      SELECT 1
        FROM public.patients p
       WHERE p.id = patient_ai_consent_events.patient_id
         AND p.physician_id = auth.uid()
    )
  );

-- There are intentionally no UPDATE or DELETE policies. A correction is a new
-- event; history is never rewritten through the application role.

CREATE INDEX patient_ai_consent_events_patient_latest_idx
  ON public.patient_ai_consent_events (patient_id, occurred_at DESC, created_at DESC, id DESC);
CREATE INDEX patient_ai_consent_events_physician_time_idx
  ON public.patient_ai_consent_events (physician_id, occurred_at DESC);

-- Preserve pre-existing attestations. The old schema did not record the actor
-- or gateway host, so those fields are honestly unknown rather than invented.
INSERT INTO public.patient_ai_consent_events (
  physician_id,
  patient_id,
  recorded_by,
  action,
  consent_kind,
  notice_version,
  notice_text,
  gateway_host,
  boundary_acknowledged,
  source,
  occurred_at
)
SELECT
  p.physician_id,
  p.id,
  NULL,
  'granted',
  COALESCE(p.ai_processing_consent_kind, 'cross-border'),
  'legacy-v1',
  CASE COALESCE(p.ai_processing_consent_kind, 'cross-border')
    WHEN 'in-canada' THEN
      'I have obtained the patient''s consent to record this encounter and send the recording to an AI service hosted in Canada for transcription and note drafting.'
    ELSE
      'I have obtained the patient''s consent to record this encounter and send the recording — the patient''s voice and what was said — to an AI service that processes data outside Canada, for transcription and note drafting.'
  END,
  NULL,
  false,
  'legacy-patient-column',
  p.ai_processing_consented_at
FROM public.patients p
WHERE p.ai_processing_consented_at IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
      FROM public.patient_ai_consent_events e
     WHERE e.patient_id = p.id
  );

-- Consent events contain patient-linked processing history and belong in the
-- same tamper-evident PHI audit stream as the chart.
CREATE TRIGGER audit_patient_ai_consent_events_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.patient_ai_consent_events
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();
