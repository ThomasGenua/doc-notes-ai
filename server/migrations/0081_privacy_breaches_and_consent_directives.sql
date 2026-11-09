-- Privacy records Canadian clinics are required to keep.
--
-- privacy_breaches: the breach record PIPEDA (s. 10.3, 24 months), PHIPA
-- (s. 12(2) patient notice; O. Reg. 329/04 s. 6.3 IPC reporting and the annual
-- statistics due March 1) and Quebec Law 25 (register of confidentiality
-- incidents, five years) expect. Owner-only. No DELETE policy and no DELETE
-- grant: a breach record has to outlive the retention period, and the safest
-- way to guarantee that is that nobody can remove it through the app.
--
-- consent_directives: a patient's instruction to withhold or limit sharing of
-- their health information (PHIPA "lockbox"). A directive is ended by setting
-- withdrawn_on, never deleted, so the chart shows what was in force when.

CREATE TABLE public.privacy_breaches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  province text NULL,
  discovered_on date NOT NULL,
  occurred_on date NULL,
  kind text NOT NULL CHECK (kind IN ('lost_or_stolen', 'unauthorized_access', 'unauthorized_disclosure', 'misdirected', 'cyber', 'other')),
  summary text NOT NULL CHECK (length(btrim(summary)) > 0 AND length(summary) <= 8000),
  information_involved text NULL CHECK (information_involved IS NULL OR length(information_involved) <= 4000),
  people_affected integer NULL CHECK (people_affected IS NULL OR people_affected >= 0),
  containment text NULL CHECK (containment IS NULL OR length(containment) <= 4000),
  significant_harm text NOT NULL DEFAULT 'not_assessed' CHECK (significant_harm IN ('not_assessed', 'yes', 'no')),
  harm_rationale text NULL CHECK (harm_rationale IS NULL OR length(harm_rationale) <= 4000),
  ipc_criteria_met boolean NULL,
  patients_notified_on date NULL,
  regulator_notified_on date NULL,
  regulator_reference text NULL CHECK (regulator_reference IS NULL OR length(regulator_reference) <= 200),
  closed_on date NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.privacy_breaches TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.privacy_breaches TO service_role;
-- Default privileges may already grant more; take delete away explicitly.
REVOKE DELETE, TRUNCATE ON public.privacy_breaches FROM authenticated, anon;

ALTER TABLE public.privacy_breaches ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_privacy_breaches_select ON public.privacy_breaches FOR SELECT TO authenticated
  USING (physician_id = auth.uid());
CREATE POLICY own_privacy_breaches_insert ON public.privacy_breaches FOR INSERT TO authenticated
  WITH CHECK (physician_id = auth.uid());
CREATE POLICY own_privacy_breaches_update ON public.privacy_breaches FOR UPDATE TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());

CREATE INDEX privacy_breaches_physician_discovered ON public.privacy_breaches (physician_id, discovered_on DESC);

CREATE TRIGGER update_privacy_breaches_updated_at BEFORE UPDATE ON public.privacy_breaches
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.consent_directives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  directive text NOT NULL CHECK (directive IN ('withhold_all', 'withhold_from_people', 'withhold_records', 'withdraw_consent_to_share')),
  scope text NOT NULL CHECK (length(btrim(scope)) > 0 AND length(scope) <= 4000),
  instructed_by text NOT NULL DEFAULT 'patient' CHECK (instructed_by IN ('patient', 'substitute_decision_maker')),
  effective_on date NOT NULL DEFAULT current_date,
  withdrawn_on date NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (withdrawn_on IS NULL OR withdrawn_on >= effective_on)
);

GRANT SELECT, INSERT, UPDATE ON public.consent_directives TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.consent_directives TO service_role;
REVOKE DELETE, TRUNCATE ON public.consent_directives FROM authenticated, anon;

ALTER TABLE public.consent_directives ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_consent_directives_select ON public.consent_directives FOR SELECT TO authenticated
  USING (physician_id = auth.uid());
CREATE POLICY own_consent_directives_insert ON public.consent_directives FOR INSERT TO authenticated
  WITH CHECK (physician_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid()));
CREATE POLICY own_consent_directives_update ON public.consent_directives FOR UPDATE TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid()));

CREATE INDEX consent_directives_patient ON public.consent_directives (patient_id, effective_on DESC);

CREATE TRIGGER update_consent_directives_updated_at BEFORE UPDATE ON public.consent_directives
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
