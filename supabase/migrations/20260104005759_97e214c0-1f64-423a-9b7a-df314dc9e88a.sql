-- Patient risk scores for risk stratification
CREATE TABLE public.patient_risk_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID,
  patient_name TEXT NOT NULL,
  physician_id UUID NOT NULL,
  score_type TEXT NOT NULL,
  score_value NUMERIC,
  risk_level TEXT NOT NULL DEFAULT 'low',
  factors JSONB DEFAULT '[]'::jsonb,
  calculated_at TIMESTAMPTZ DEFAULT now(),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.patient_risk_scores ENABLE ROW LEVEL SECURITY;

-- RLS policies
CREATE POLICY "Physicians can view their own risk scores"
ON public.patient_risk_scores FOR SELECT
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own risk scores"
ON public.patient_risk_scores FOR INSERT
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own risk scores"
ON public.patient_risk_scores FOR UPDATE
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own risk scores"
ON public.patient_risk_scores FOR DELETE
USING (auth.uid() = physician_id);

-- Prior authorizations table
CREATE TABLE public.prior_authorizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID,
  patient_name TEXT NOT NULL,
  physician_id UUID NOT NULL,
  prescription_id UUID,
  medication_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  submitted_at TIMESTAMPTZ,
  response_at TIMESTAMPTZ,
  denial_reason TEXT,
  appeal_notes TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.prior_authorizations ENABLE ROW LEVEL SECURITY;

-- RLS policies
CREATE POLICY "Physicians can view their own prior auths"
ON public.prior_authorizations FOR SELECT
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own prior auths"
ON public.prior_authorizations FOR INSERT
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own prior auths"
ON public.prior_authorizations FOR UPDATE
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own prior auths"
ON public.prior_authorizations FOR DELETE
USING (auth.uid() = physician_id);

-- Triggers for updated_at
CREATE TRIGGER update_patient_risk_scores_updated_at
BEFORE UPDATE ON public.patient_risk_scores
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_prior_authorizations_updated_at
BEFORE UPDATE ON public.prior_authorizations
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();