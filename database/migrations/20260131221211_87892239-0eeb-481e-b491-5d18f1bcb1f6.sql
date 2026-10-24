-- Create patient_insurance table for Phase 1
CREATE TABLE public.patient_insurance (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  is_primary BOOLEAN NOT NULL DEFAULT true,
  payer_name TEXT NOT NULL,
  payer_id TEXT,
  member_id TEXT NOT NULL,
  group_number TEXT,
  subscriber_name TEXT,
  subscriber_dob DATE,
  relationship_to_patient TEXT DEFAULT 'self' CHECK (relationship_to_patient IN ('self', 'spouse', 'child', 'other')),
  plan_type TEXT DEFAULT 'other' CHECK (plan_type IN ('HMO', 'PPO', 'Medicare', 'Medicaid', 'Other')),
  effective_date DATE,
  termination_date DATE,
  copay_amount DECIMAL(10,2),
  deductible_amount DECIMAL(10,2),
  insurance_phone TEXT,
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Create payers directory table for Phase 6
CREATE TABLE public.payers (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  name TEXT NOT NULL,
  payer_id TEXT,
  electronic_payer_id TEXT,
  address TEXT,
  phone TEXT,
  fax TEXT,
  email TEXT,
  website TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Create fee_schedules table for Phase 6
CREATE TABLE public.fee_schedules (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  payer_id UUID REFERENCES public.payers(id) ON DELETE CASCADE,
  cpt_code TEXT NOT NULL,
  description TEXT,
  contracted_rate DECIMAL(10,2) NOT NULL,
  effective_date DATE,
  termination_date DATE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Create claims table for Phase 4
CREATE TABLE public.claims (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
  insurance_id UUID REFERENCES public.patient_insurance(id) ON DELETE SET NULL,
  superbill_id UUID,
  claim_number TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'pending', 'paid', 'denied', 'appealed', 'void')),
  submitted_at TIMESTAMP WITH TIME ZONE,
  service_date DATE NOT NULL,
  patient_name TEXT NOT NULL,
  payer_name TEXT,
  total_billed DECIMAL(10,2) NOT NULL DEFAULT 0,
  total_allowed DECIMAL(10,2),
  total_paid DECIMAL(10,2),
  patient_responsibility DECIMAL(10,2),
  denial_reason TEXT,
  appeal_notes TEXT,
  claim_data JSONB DEFAULT '{}',
  era_data JSONB,
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Create claim_payments table for Phase 5
CREATE TABLE public.claim_payments (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  claim_id UUID NOT NULL REFERENCES public.claims(id) ON DELETE CASCADE,
  payment_type TEXT NOT NULL CHECK (payment_type IN ('insurance', 'patient', 'adjustment', 'write_off')),
  payment_date DATE NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  check_number TEXT,
  eft_number TEXT,
  adjustment_reason TEXT,
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS on all tables
ALTER TABLE public.patient_insurance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fee_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.claim_payments ENABLE ROW LEVEL SECURITY;

-- RLS policies for patient_insurance
CREATE POLICY "Physicians can view their own patient insurance"
  ON public.patient_insurance FOR SELECT
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own patient insurance"
  ON public.patient_insurance FOR INSERT
  WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own patient insurance"
  ON public.patient_insurance FOR UPDATE
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own patient insurance"
  ON public.patient_insurance FOR DELETE
  USING (auth.uid() = physician_id);

-- RLS policies for payers
CREATE POLICY "Physicians can view their own payers"
  ON public.payers FOR SELECT
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own payers"
  ON public.payers FOR INSERT
  WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own payers"
  ON public.payers FOR UPDATE
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own payers"
  ON public.payers FOR DELETE
  USING (auth.uid() = physician_id);

-- RLS policies for fee_schedules
CREATE POLICY "Physicians can view their own fee schedules"
  ON public.fee_schedules FOR SELECT
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own fee schedules"
  ON public.fee_schedules FOR INSERT
  WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own fee schedules"
  ON public.fee_schedules FOR UPDATE
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own fee schedules"
  ON public.fee_schedules FOR DELETE
  USING (auth.uid() = physician_id);

-- RLS policies for claims
CREATE POLICY "Physicians can view their own claims"
  ON public.claims FOR SELECT
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own claims"
  ON public.claims FOR INSERT
  WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own claims"
  ON public.claims FOR UPDATE
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own claims"
  ON public.claims FOR DELETE
  USING (auth.uid() = physician_id);

-- RLS policies for claim_payments
CREATE POLICY "Physicians can view their own claim payments"
  ON public.claim_payments FOR SELECT
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own claim payments"
  ON public.claim_payments FOR INSERT
  WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own claim payments"
  ON public.claim_payments FOR UPDATE
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own claim payments"
  ON public.claim_payments FOR DELETE
  USING (auth.uid() = physician_id);

-- Create indexes for performance
CREATE INDEX idx_patient_insurance_patient_id ON public.patient_insurance(patient_id);
CREATE INDEX idx_patient_insurance_physician_id ON public.patient_insurance(physician_id);
CREATE INDEX idx_claims_patient_id ON public.claims(patient_id);
CREATE INDEX idx_claims_physician_id ON public.claims(physician_id);
CREATE INDEX idx_claims_status ON public.claims(status);
CREATE INDEX idx_claim_payments_claim_id ON public.claim_payments(claim_id);
CREATE INDEX idx_fee_schedules_payer_id ON public.fee_schedules(payer_id);
CREATE INDEX idx_fee_schedules_cpt_code ON public.fee_schedules(cpt_code);

-- Add updated_at trigger for patient_insurance
CREATE TRIGGER update_patient_insurance_updated_at
  BEFORE UPDATE ON public.patient_insurance
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- Add updated_at trigger for payers
CREATE TRIGGER update_payers_updated_at
  BEFORE UPDATE ON public.payers
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- Add updated_at trigger for fee_schedules
CREATE TRIGGER update_fee_schedules_updated_at
  BEFORE UPDATE ON public.fee_schedules
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- Add updated_at trigger for claims
CREATE TRIGGER update_claims_updated_at
  BEFORE UPDATE ON public.claims
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();