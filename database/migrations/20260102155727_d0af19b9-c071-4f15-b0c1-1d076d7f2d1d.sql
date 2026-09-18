-- Create tasks table for task/to-do management
CREATE TABLE public.tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
  patient_name TEXT,
  title TEXT NOT NULL,
  description TEXT,
  task_type TEXT NOT NULL DEFAULT 'general',
  priority TEXT NOT NULL DEFAULT 'medium',
  status TEXT NOT NULL DEFAULT 'pending',
  due_date DATE,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable RLS for tasks
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;

-- RLS policies for tasks
CREATE POLICY "Physicians can view their own tasks"
ON public.tasks FOR SELECT
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own tasks"
ON public.tasks FOR INSERT
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own tasks"
ON public.tasks FOR UPDATE
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own tasks"
ON public.tasks FOR DELETE
USING (auth.uid() = physician_id);

-- Create trigger for tasks updated_at
CREATE TRIGGER update_tasks_updated_at
BEFORE UPDATE ON public.tasks
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();

-- Create patient_documents table for document metadata
CREATE TABLE public.patient_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID REFERENCES public.patients(id) ON DELETE CASCADE,
  patient_name TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  category TEXT DEFAULT 'general',
  description TEXT,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable RLS for patient_documents
ALTER TABLE public.patient_documents ENABLE ROW LEVEL SECURITY;

-- RLS policies for patient_documents
CREATE POLICY "Physicians can view their own documents"
ON public.patient_documents FOR SELECT
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own documents"
ON public.patient_documents FOR INSERT
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own documents"
ON public.patient_documents FOR UPDATE
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own documents"
ON public.patient_documents FOR DELETE
USING (auth.uid() = physician_id);

-- Create immunizations table
CREATE TABLE public.immunizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  patient_id UUID REFERENCES public.patients(id) ON DELETE CASCADE,
  patient_name TEXT NOT NULL,
  vaccine_name TEXT NOT NULL,
  vaccine_code TEXT,
  dose_number INTEGER DEFAULT 1,
  administered_date DATE NOT NULL,
  expiration_date DATE,
  lot_number TEXT,
  manufacturer TEXT,
  site TEXT,
  route TEXT,
  administering_provider TEXT,
  notes TEXT,
  next_dose_due DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable RLS for immunizations
ALTER TABLE public.immunizations ENABLE ROW LEVEL SECURITY;

-- RLS policies for immunizations
CREATE POLICY "Physicians can view their own immunizations"
ON public.immunizations FOR SELECT
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own immunizations"
ON public.immunizations FOR INSERT
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own immunizations"
ON public.immunizations FOR UPDATE
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own immunizations"
ON public.immunizations FOR DELETE
USING (auth.uid() = physician_id);

-- Create trigger for immunizations updated_at
CREATE TRIGGER update_immunizations_updated_at
BEFORE UPDATE ON public.immunizations
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();

-- Create storage bucket for patient documents
INSERT INTO storage.buckets (id, name, public)
VALUES ('patient-documents', 'patient-documents', false);

-- Storage RLS policies
CREATE POLICY "Physicians can upload documents"
ON storage.objects FOR INSERT
WITH CHECK (
  bucket_id = 'patient-documents' 
  AND auth.uid()::text = (storage.foldername(name))[1]
);

CREATE POLICY "Physicians can view their documents"
ON storage.objects FOR SELECT
USING (
  bucket_id = 'patient-documents' 
  AND auth.uid()::text = (storage.foldername(name))[1]
);

CREATE POLICY "Physicians can update their documents"
ON storage.objects FOR UPDATE
USING (
  bucket_id = 'patient-documents' 
  AND auth.uid()::text = (storage.foldername(name))[1]
);

CREATE POLICY "Physicians can delete their documents"
ON storage.objects FOR DELETE
USING (
  bucket_id = 'patient-documents' 
  AND auth.uid()::text = (storage.foldername(name))[1]
);