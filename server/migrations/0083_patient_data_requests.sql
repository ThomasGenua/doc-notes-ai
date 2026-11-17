-- Patients' requests for a copy of their record, or for it to be deleted.
--
-- A request is logged when it arrives and answered within 30 days (PHIPA
-- s. 54(2), PIPEDA s. 8(3), Alberta HIA s. 12, Quebec's private-sector act
-- s. 32; BC PIPA s. 29 counts 30 days without Saturdays or holidays). The
-- deadline and the retention rule that decides whether a chart may be deleted
-- live in src/lib/privacyRules.ts.
--
-- Answering a deletion request never deletes the chart here: patients and
-- patient_notes already refuse DELETE, and a clinical record has to be kept for
-- the college's minimum period. The log records what was decided and why.
--
-- No DELETE policy and no DELETE grant: the log is evidence of how a request
-- was handled. Rows go with the patient (ON DELETE CASCADE), like
-- consent_directives, so an authorised purge of a chart takes its log with it.

CREATE TABLE public.patient_data_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('export', 'deletion')),
  province text NULL,
  received_on date NOT NULL DEFAULT current_date,
  requested_by text NOT NULL DEFAULT 'patient' CHECK (requested_by IN ('patient', 'substitute_decision_maker')),
  details text NULL CHECK (details IS NULL OR length(details) <= 4000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'fulfilled', 'partly_fulfilled', 'refused')),
  exported_on date NULL,
  responded_on date NULL,
  response_note text NULL CHECK (response_note IS NULL OR length(response_note) <= 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'open' OR responded_on IS NOT NULL),
  CHECK (responded_on IS NULL OR responded_on >= received_on),
  -- An access request is only done once the record was actually produced.
  CHECK (kind <> 'export' OR status IN ('open', 'refused') OR exported_on IS NOT NULL),
  -- A refusal or partial answer carries its reason, which the patient is owed.
  CHECK (status IN ('open', 'fulfilled') OR length(btrim(coalesce(response_note, ''))) > 0)
);

GRANT SELECT, INSERT, UPDATE ON public.patient_data_requests TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.patient_data_requests TO service_role;
REVOKE DELETE, TRUNCATE ON public.patient_data_requests FROM authenticated, anon;

ALTER TABLE public.patient_data_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_patient_data_requests_select ON public.patient_data_requests FOR SELECT TO authenticated
  USING (physician_id = auth.uid());
CREATE POLICY own_patient_data_requests_insert ON public.patient_data_requests FOR INSERT TO authenticated
  WITH CHECK (physician_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid()));
CREATE POLICY own_patient_data_requests_update ON public.patient_data_requests FOR UPDATE TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid()));

CREATE INDEX patient_data_requests_physician_received ON public.patient_data_requests (physician_id, received_on DESC);
CREATE INDEX patient_data_requests_patient ON public.patient_data_requests (patient_id);

CREATE TRIGGER update_patient_data_requests_updated_at BEFORE UPDATE ON public.patient_data_requests
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
