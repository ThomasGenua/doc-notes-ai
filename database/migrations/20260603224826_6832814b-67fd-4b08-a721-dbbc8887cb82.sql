
-- CDS rule fires
CREATE TABLE public.cds_rule_fires (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  patient_id uuid,
  encounter_id uuid,
  rule_id text NOT NULL,
  rule_title text,
  severity text,
  status text NOT NULL DEFAULT 'fired',
  dismissed_reason text,
  dismissed_by uuid,
  dismissed_at timestamptz,
  fired_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cds_rule_fires TO authenticated;
GRANT ALL ON public.cds_rule_fires TO service_role;
ALTER TABLE public.cds_rule_fires ENABLE ROW LEVEL SECURITY;
CREATE POLICY "phys_own_cds_fires" ON public.cds_rule_fires
  FOR ALL TO authenticated
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id);
CREATE INDEX idx_cds_fires_patient ON public.cds_rule_fires(patient_id, rule_id, fired_at DESC);

-- Medication reconciliations
CREATE TABLE public.medication_reconciliations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  encounter_id uuid,
  reconciled_by uuid NOT NULL,
  reconciled_at timestamptz NOT NULL DEFAULT now(),
  snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.medication_reconciliations TO authenticated;
GRANT ALL ON public.medication_reconciliations TO service_role;
ALTER TABLE public.medication_reconciliations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "phys_own_med_recon" ON public.medication_reconciliations
  FOR ALL TO authenticated
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id);
CREATE INDEX idx_med_recon_patient ON public.medication_reconciliations(patient_id, reconciled_at DESC);
