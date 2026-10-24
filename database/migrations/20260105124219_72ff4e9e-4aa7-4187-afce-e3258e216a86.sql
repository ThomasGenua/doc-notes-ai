-- Phase 12: Staff schedules, practice locations, compliance records, and patient contact preferences

-- Staff Schedules table
CREATE TABLE public.staff_schedules (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  staff_id UUID NOT NULL,
  staff_name TEXT NOT NULL,
  practice_id UUID REFERENCES public.practices(id),
  day_of_week INTEGER NOT NULL CHECK (day_of_week >= 0 AND day_of_week <= 6),
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  is_available BOOLEAN DEFAULT true,
  location_id UUID,
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Practice Locations table
CREATE TABLE public.practice_locations (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  practice_id UUID REFERENCES public.practices(id),
  name TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  fax TEXT,
  email TEXT,
  is_primary BOOLEAN DEFAULT false,
  timezone TEXT DEFAULT 'America/New_York',
  operating_hours JSONB,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Compliance Records table (HIPAA training, certifications, etc.)
CREATE TABLE public.compliance_records (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  staff_id UUID NOT NULL,
  staff_name TEXT NOT NULL,
  practice_id UUID REFERENCES public.practices(id),
  record_type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  completed_at TIMESTAMP WITH TIME ZONE,
  expires_at TIMESTAMP WITH TIME ZONE,
  status TEXT DEFAULT 'pending',
  certificate_url TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Add patient communication preferences columns
ALTER TABLE public.patients 
ADD COLUMN IF NOT EXISTS preferred_contact_method TEXT DEFAULT 'phone',
ADD COLUMN IF NOT EXISTS contact_time_preference TEXT DEFAULT 'anytime',
ADD COLUMN IF NOT EXISTS language_preference TEXT DEFAULT 'English',
ADD COLUMN IF NOT EXISTS marketing_opt_out BOOLEAN DEFAULT false;

-- Enable RLS on all new tables
ALTER TABLE public.staff_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.practice_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compliance_records ENABLE ROW LEVEL SECURITY;

-- RLS policies for staff_schedules
CREATE POLICY "Users can view staff schedules" ON public.staff_schedules
  FOR SELECT USING (staff_id = auth.uid());

CREATE POLICY "Users can manage their own schedule" ON public.staff_schedules
  FOR ALL USING (staff_id = auth.uid());

-- RLS policies for practice_locations
CREATE POLICY "Users can view practice locations" ON public.practice_locations
  FOR SELECT USING (true);

CREATE POLICY "Practice admins can manage locations" ON public.practice_locations
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.practice_members pm
      WHERE pm.practice_id = practice_locations.practice_id
      AND pm.user_id = auth.uid()
      AND pm.role IN ('admin', 'owner')
    )
  );

-- RLS policies for compliance_records
CREATE POLICY "Users can view their own compliance records" ON public.compliance_records
  FOR SELECT USING (staff_id = auth.uid());

CREATE POLICY "Users can manage their own compliance records" ON public.compliance_records
  FOR ALL USING (staff_id = auth.uid());

-- Create indexes for performance
CREATE INDEX idx_staff_schedules_staff_id ON public.staff_schedules(staff_id);
CREATE INDEX idx_staff_schedules_day ON public.staff_schedules(day_of_week);
CREATE INDEX idx_practice_locations_practice ON public.practice_locations(practice_id);
CREATE INDEX idx_compliance_records_staff ON public.compliance_records(staff_id);
CREATE INDEX idx_compliance_records_expires ON public.compliance_records(expires_at);

-- Add triggers for updated_at
CREATE TRIGGER update_staff_schedules_updated_at
  BEFORE UPDATE ON public.staff_schedules
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_practice_locations_updated_at
  BEFORE UPDATE ON public.practice_locations
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_compliance_records_updated_at
  BEFORE UPDATE ON public.compliance_records
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();