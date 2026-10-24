-- Create message_templates table
CREATE TABLE public.message_templates (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  subject TEXT NOT NULL,
  content TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT false,
  use_count INTEGER DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.message_templates ENABLE ROW LEVEL SECURITY;

-- Create policies
CREATE POLICY "Physicians can view their own message templates" ON public.message_templates
  FOR SELECT USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own message templates" ON public.message_templates
  FOR INSERT WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own message templates" ON public.message_templates
  FOR UPDATE USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own message templates" ON public.message_templates
  FOR DELETE USING (auth.uid() = physician_id);

-- Create care_gaps table for preventive care tracking
CREATE TABLE public.care_gaps (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  patient_id UUID REFERENCES public.patients(id),
  patient_name TEXT NOT NULL,
  gap_type TEXT NOT NULL,
  description TEXT NOT NULL,
  due_date DATE,
  last_completed DATE,
  status TEXT NOT NULL DEFAULT 'open',
  priority TEXT NOT NULL DEFAULT 'medium',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.care_gaps ENABLE ROW LEVEL SECURITY;

-- Create policies
CREATE POLICY "Physicians can view their own care gaps" ON public.care_gaps
  FOR SELECT USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own care gaps" ON public.care_gaps
  FOR INSERT WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own care gaps" ON public.care_gaps
  FOR UPDATE USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own care gaps" ON public.care_gaps
  FOR DELETE USING (auth.uid() = physician_id);

-- Create superbills table for billing
CREATE TABLE public.superbills (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  patient_id UUID REFERENCES public.patients(id),
  patient_name TEXT NOT NULL,
  appointment_id UUID REFERENCES public.appointments(id),
  service_date DATE NOT NULL,
  diagnosis_codes JSONB DEFAULT '[]',
  procedure_codes JSONB DEFAULT '[]',
  total_charges NUMERIC(10,2),
  status TEXT NOT NULL DEFAULT 'draft',
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.superbills ENABLE ROW LEVEL SECURITY;

-- Create policies
CREATE POLICY "Physicians can view their own superbills" ON public.superbills
  FOR SELECT USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own superbills" ON public.superbills
  FOR INSERT WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own superbills" ON public.superbills
  FOR UPDATE USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own superbills" ON public.superbills
  FOR DELETE USING (auth.uid() = physician_id);

-- Add triggers for updated_at
CREATE TRIGGER update_message_templates_updated_at
  BEFORE UPDATE ON public.message_templates
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_care_gaps_updated_at
  BEFORE UPDATE ON public.care_gaps
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_superbills_updated_at
  BEFORE UPDATE ON public.superbills
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();