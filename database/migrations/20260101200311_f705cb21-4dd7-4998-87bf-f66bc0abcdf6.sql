-- Create appointments table
CREATE TABLE public.appointments (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
  patient_name TEXT NOT NULL,
  appointment_type TEXT NOT NULL DEFAULT 'follow-up',
  scheduled_at TIMESTAMP WITH TIME ZONE NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 30,
  status TEXT NOT NULL DEFAULT 'scheduled',
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Create note_templates table
CREATE TABLE public.note_templates (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  name TEXT NOT NULL,
  template_type TEXT NOT NULL DEFAULT 'general',
  subjective TEXT,
  objective TEXT,
  assessment TEXT,
  plan TEXT,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Create lab_results table
CREATE TABLE public.lab_results (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
  patient_name TEXT NOT NULL,
  test_name TEXT NOT NULL,
  test_category TEXT,
  value DECIMAL,
  unit TEXT,
  reference_range TEXT,
  is_abnormal BOOLEAN NOT NULL DEFAULT false,
  test_date DATE NOT NULL,
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS on all tables
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.note_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_results ENABLE ROW LEVEL SECURITY;

-- Appointments RLS policies
CREATE POLICY "Physicians can view their own appointments" 
ON public.appointments FOR SELECT 
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own appointments" 
ON public.appointments FOR INSERT 
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own appointments" 
ON public.appointments FOR UPDATE 
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own appointments" 
ON public.appointments FOR DELETE 
USING (auth.uid() = physician_id);

-- Note templates RLS policies
CREATE POLICY "Physicians can view their own templates" 
ON public.note_templates FOR SELECT 
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own templates" 
ON public.note_templates FOR INSERT 
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own templates" 
ON public.note_templates FOR UPDATE 
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own templates" 
ON public.note_templates FOR DELETE 
USING (auth.uid() = physician_id);

-- Lab results RLS policies
CREATE POLICY "Physicians can view their own lab results" 
ON public.lab_results FOR SELECT 
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own lab results" 
ON public.lab_results FOR INSERT 
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own lab results" 
ON public.lab_results FOR UPDATE 
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own lab results" 
ON public.lab_results FOR DELETE 
USING (auth.uid() = physician_id);

-- Add triggers for updated_at
CREATE TRIGGER update_appointments_updated_at
BEFORE UPDATE ON public.appointments
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_note_templates_updated_at
BEFORE UPDATE ON public.note_templates
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();