-- Create patient_problems table
CREATE TABLE public.patient_problems (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  patient_id UUID REFERENCES public.patients(id),
  patient_name TEXT NOT NULL,
  problem_name TEXT NOT NULL,
  icd_code TEXT,
  onset_date DATE,
  resolution_date DATE,
  status TEXT NOT NULL DEFAULT 'active',
  severity TEXT DEFAULT 'moderate',
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.patient_problems ENABLE ROW LEVEL SECURITY;

-- RLS policies for patient_problems
CREATE POLICY "Physicians can view their own patient problems"
ON public.patient_problems FOR SELECT
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own patient problems"
ON public.patient_problems FOR INSERT
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own patient problems"
ON public.patient_problems FOR UPDATE
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own patient problems"
ON public.patient_problems FOR DELETE
USING (auth.uid() = physician_id);

-- Create medication_favorites table
CREATE TABLE public.medication_favorites (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  medication_name TEXT NOT NULL,
  default_dosage TEXT NOT NULL,
  default_frequency TEXT NOT NULL,
  default_duration TEXT,
  default_quantity INTEGER,
  default_refills INTEGER DEFAULT 0,
  default_instructions TEXT,
  warnings TEXT[],
  use_count INTEGER DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.medication_favorites ENABLE ROW LEVEL SECURITY;

-- RLS policies for medication_favorites
CREATE POLICY "Physicians can view their own medication favorites"
ON public.medication_favorites FOR SELECT
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own medication favorites"
ON public.medication_favorites FOR INSERT
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own medication favorites"
ON public.medication_favorites FOR UPDATE
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own medication favorites"
ON public.medication_favorites FOR DELETE
USING (auth.uid() = physician_id);

-- Create pinned_patients table
CREATE TABLE public.pinned_patients (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID NOT NULL,
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  pinned_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  UNIQUE(physician_id, patient_id)
);

-- Enable RLS
ALTER TABLE public.pinned_patients ENABLE ROW LEVEL SECURITY;

-- RLS policies for pinned_patients
CREATE POLICY "Physicians can view their own pinned patients"
ON public.pinned_patients FOR SELECT
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own pinned patients"
ON public.pinned_patients FOR INSERT
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own pinned patients"
ON public.pinned_patients FOR DELETE
USING (auth.uid() = physician_id);

-- Add triggers for updated_at
CREATE TRIGGER update_patient_problems_updated_at
  BEFORE UPDATE ON public.patient_problems
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_medication_favorites_updated_at
  BEFORE UPDATE ON public.medication_favorites
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();