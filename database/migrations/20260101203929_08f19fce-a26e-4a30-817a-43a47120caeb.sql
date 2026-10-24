-- Vitals table for tracking patient vital signs
CREATE TABLE public.vitals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
  patient_name TEXT NOT NULL,
  blood_pressure_systolic INTEGER,
  blood_pressure_diastolic INTEGER,
  heart_rate INTEGER,
  temperature DECIMAL(4,1),
  weight DECIMAL(5,1),
  height DECIMAL(5,1),
  oxygen_saturation INTEGER,
  respiratory_rate INTEGER,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.vitals ENABLE ROW LEVEL SECURITY;

-- RLS policies for vitals
CREATE POLICY "Physicians can view their own vitals"
  ON public.vitals FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own vitals"
  ON public.vitals FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own vitals"
  ON public.vitals FOR UPDATE USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own vitals"
  ON public.vitals FOR DELETE USING (auth.uid() = physician_id);

-- Trigger for updated_at
CREATE TRIGGER update_vitals_updated_at
  BEFORE UPDATE ON public.vitals
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- Add UPDATE policy to chat_conversations (currently missing)
CREATE POLICY "Users can update their own conversations"
  ON public.chat_conversations FOR UPDATE USING (auth.uid() = physician_id);