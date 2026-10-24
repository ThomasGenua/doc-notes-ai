
-- 1. Disease Flowsheets
CREATE TABLE public.disease_flowsheets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT NOT NULL,
  condition_type TEXT NOT NULL DEFAULT 'diabetes',
  recorded_date DATE NOT NULL DEFAULT CURRENT_DATE,
  metrics JSONB NOT NULL DEFAULT '{}',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.disease_flowsheets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own flowsheets" ON public.disease_flowsheets FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own flowsheets" ON public.disease_flowsheets FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own flowsheets" ON public.disease_flowsheets FOR UPDATE USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own flowsheets" ON public.disease_flowsheets FOR DELETE USING (auth.uid() = physician_id);

CREATE TRIGGER update_disease_flowsheets_updated_at BEFORE UPDATE ON public.disease_flowsheets FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 2. Provider Credentials
CREATE TABLE public.provider_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  credential_type TEXT NOT NULL,
  credential_name TEXT NOT NULL,
  issuing_body TEXT,
  credential_number TEXT,
  issue_date DATE,
  expiration_date DATE,
  status TEXT DEFAULT 'active',
  reminder_days INTEGER DEFAULT 90,
  document_url TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.provider_credentials ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own credentials" ON public.provider_credentials FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own credentials" ON public.provider_credentials FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own credentials" ON public.provider_credentials FOR UPDATE USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own credentials" ON public.provider_credentials FOR DELETE USING (auth.uid() = physician_id);

CREATE TRIGGER update_provider_credentials_updated_at BEFORE UPDATE ON public.provider_credentials FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
