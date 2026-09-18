-- Create audit_logs table
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  action TEXT NOT NULL,
  table_name TEXT NOT NULL,
  record_id UUID,
  patient_id UUID,
  patient_name TEXT,
  old_values JSONB,
  new_values JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- RLS policies for audit_logs
CREATE POLICY "Physicians can view their own audit logs"
ON public.audit_logs
FOR SELECT
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own audit logs"
ON public.audit_logs
FOR INSERT
WITH CHECK (auth.uid() = physician_id);

-- Create clinical_alerts table
CREATE TABLE public.clinical_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT,
  alert_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  title TEXT NOT NULL,
  description TEXT,
  is_dismissed BOOLEAN DEFAULT false,
  dismissed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.clinical_alerts ENABLE ROW LEVEL SECURITY;

-- RLS policies for clinical_alerts
CREATE POLICY "Physicians can view their own alerts"
ON public.clinical_alerts
FOR SELECT
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own alerts"
ON public.clinical_alerts
FOR INSERT
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own alerts"
ON public.clinical_alerts
FOR UPDATE
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own alerts"
ON public.clinical_alerts
FOR DELETE
USING (auth.uid() = physician_id);

-- Create indexes for better performance
CREATE INDEX idx_audit_logs_physician_id ON public.audit_logs(physician_id);
CREATE INDEX idx_audit_logs_created_at ON public.audit_logs(created_at DESC);
CREATE INDEX idx_audit_logs_table_name ON public.audit_logs(table_name);
CREATE INDEX idx_clinical_alerts_physician_id ON public.clinical_alerts(physician_id);
CREATE INDEX idx_clinical_alerts_patient_id ON public.clinical_alerts(patient_id);
CREATE INDEX idx_clinical_alerts_is_dismissed ON public.clinical_alerts(is_dismissed);