-- Add check_in_status column to appointments table
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS check_in_status TEXT DEFAULT 'scheduled';

-- Create intake_forms table for pre-visit questionnaires
CREATE TABLE IF NOT EXISTS public.intake_forms (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  physician_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  form_type TEXT NOT NULL DEFAULT 'general',
  questions JSONB NOT NULL DEFAULT '[]',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Create intake_responses table for patient responses
CREATE TABLE IF NOT EXISTS public.intake_responses (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  form_id UUID REFERENCES public.intake_forms(id) ON DELETE CASCADE NOT NULL,
  patient_id UUID REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  responses JSONB NOT NULL DEFAULT '{}',
  submitted_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.intake_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intake_responses ENABLE ROW LEVEL SECURITY;

-- RLS Policies for intake_forms
DROP POLICY IF EXISTS "Users can view their own intake forms" ON public.intake_forms;
DROP POLICY IF EXISTS "Users can create their own intake forms" ON public.intake_forms;
DROP POLICY IF EXISTS "Users can update their own intake forms" ON public.intake_forms;
DROP POLICY IF EXISTS "Users can delete their own intake forms" ON public.intake_forms;

CREATE POLICY "Users can view their own intake forms" ON public.intake_forms FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Users can create their own intake forms" ON public.intake_forms FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Users can update their own intake forms" ON public.intake_forms FOR UPDATE USING (auth.uid() = physician_id);
CREATE POLICY "Users can delete their own intake forms" ON public.intake_forms FOR DELETE USING (auth.uid() = physician_id);

-- RLS Policies for intake_responses
DROP POLICY IF EXISTS "Users can view responses for their forms" ON public.intake_responses;
DROP POLICY IF EXISTS "Anyone can create responses" ON public.intake_responses;
DROP POLICY IF EXISTS "Users can update responses for their forms" ON public.intake_responses;

CREATE POLICY "Users can view responses for their forms" ON public.intake_responses FOR SELECT 
USING (EXISTS (SELECT 1 FROM public.intake_forms WHERE id = form_id AND physician_id = auth.uid()));
CREATE POLICY "Anyone can create responses" ON public.intake_responses FOR INSERT WITH CHECK (true);
CREATE POLICY "Users can update responses for their forms" ON public.intake_responses FOR UPDATE 
USING (EXISTS (SELECT 1 FROM public.intake_forms WHERE id = form_id AND physician_id = auth.uid()));

-- Enable realtime for appointments
ALTER PUBLICATION supabase_realtime ADD TABLE public.appointments;

-- Create triggers
DROP TRIGGER IF EXISTS update_intake_forms_updated_at ON public.intake_forms;
DROP TRIGGER IF EXISTS update_intake_responses_updated_at ON public.intake_responses;

CREATE TRIGGER update_intake_forms_updated_at BEFORE UPDATE ON public.intake_forms 
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_intake_responses_updated_at BEFORE UPDATE ON public.intake_responses 
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();