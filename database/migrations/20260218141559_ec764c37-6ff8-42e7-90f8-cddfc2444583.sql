
-- 1. Referrals table
CREATE TABLE public.referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT NOT NULL,
  referring_provider TEXT,
  specialist_name TEXT NOT NULL,
  specialty TEXT NOT NULL,
  reason TEXT NOT NULL,
  icd_code TEXT,
  urgency TEXT DEFAULT 'routine',
  status TEXT DEFAULT 'pending',
  scheduled_date DATE,
  notes TEXT,
  outcome TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Physicians can view their own referrals" ON public.referrals FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own referrals" ON public.referrals FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own referrals" ON public.referrals FOR UPDATE USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own referrals" ON public.referrals FOR DELETE USING (auth.uid() = physician_id);

-- 2. Care plans table
CREATE TABLE public.care_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT NOT NULL,
  title TEXT NOT NULL,
  diagnosis TEXT,
  icd_code TEXT,
  status TEXT DEFAULT 'active',
  start_date DATE DEFAULT CURRENT_DATE,
  target_date DATE,
  goals JSONB NOT NULL DEFAULT '[]',
  interventions JSONB NOT NULL DEFAULT '[]',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.care_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Physicians can view their own care plans" ON public.care_plans FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own care plans" ON public.care_plans FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own care plans" ON public.care_plans FOR UPDATE USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own care plans" ON public.care_plans FOR DELETE USING (auth.uid() = physician_id);

-- 3. Incident reports table
CREATE TABLE public.incident_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT,
  incident_date TIMESTAMPTZ NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  severity TEXT NOT NULL DEFAULT 'low',
  location TEXT,
  description TEXT NOT NULL,
  contributing_factors TEXT,
  immediate_actions TEXT,
  follow_up_actions TEXT,
  status TEXT DEFAULT 'reported',
  reported_by TEXT,
  reviewed_by UUID,
  reviewed_at TIMESTAMPTZ,
  root_cause TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.incident_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Physicians can view their own incidents" ON public.incident_reports FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own incidents" ON public.incident_reports FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own incidents" ON public.incident_reports FOR UPDATE USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own incidents" ON public.incident_reports FOR DELETE USING (auth.uid() = physician_id);

-- 4. Payment plans table
CREATE TABLE public.payment_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT NOT NULL,
  total_amount NUMERIC NOT NULL,
  monthly_amount NUMERIC NOT NULL,
  remaining_balance NUMERIC NOT NULL,
  start_date DATE NOT NULL,
  next_payment_date DATE,
  num_installments INTEGER NOT NULL,
  installments_paid INTEGER DEFAULT 0,
  status TEXT DEFAULT 'active',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.payment_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Physicians can view their own payment plans" ON public.payment_plans FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own payment plans" ON public.payment_plans FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own payment plans" ON public.payment_plans FOR UPDATE USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own payment plans" ON public.payment_plans FOR DELETE USING (auth.uid() = physician_id);

-- 5. Recall list table
CREATE TABLE public.recall_list (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT NOT NULL,
  recall_type TEXT NOT NULL DEFAULT 'annual_visit',
  last_visit_date DATE,
  due_date DATE NOT NULL,
  status TEXT DEFAULT 'pending',
  attempts INTEGER DEFAULT 0,
  last_contact_date TIMESTAMPTZ,
  contact_method TEXT DEFAULT 'phone',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.recall_list ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Physicians can view their own recall list" ON public.recall_list FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own recall list" ON public.recall_list FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own recall list" ON public.recall_list FOR UPDATE USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own recall list" ON public.recall_list FOR DELETE USING (auth.uid() = physician_id);
