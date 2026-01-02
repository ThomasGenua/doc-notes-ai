-- Prescription refill tracking columns
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS expiration_date date;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS last_refill_date timestamp with time zone;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS refills_remaining integer DEFAULT 0;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS status text DEFAULT 'active';

-- Recurring appointments columns
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS is_recurring boolean DEFAULT false;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS recurrence_pattern text;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS recurrence_end_date date;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS parent_appointment_id uuid REFERENCES appointments(id);

-- Lab annotations column
ALTER TABLE lab_results ADD COLUMN IF NOT EXISTS physician_notes text;

-- Appointment waitlist table
CREATE TABLE IF NOT EXISTS public.appointment_waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  patient_id uuid REFERENCES patients(id),
  patient_name text NOT NULL,
  preferred_date_start date,
  preferred_date_end date,
  preferred_time text DEFAULT 'any',
  appointment_type text DEFAULT 'follow-up',
  notes text,
  status text DEFAULT 'waiting',
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);

-- Enable RLS on waitlist
ALTER TABLE public.appointment_waitlist ENABLE ROW LEVEL SECURITY;

-- RLS policies for waitlist
CREATE POLICY "Physicians can view their own waitlist entries" 
ON public.appointment_waitlist 
FOR SELECT 
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own waitlist entries" 
ON public.appointment_waitlist 
FOR INSERT 
WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own waitlist entries" 
ON public.appointment_waitlist 
FOR UPDATE 
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own waitlist entries" 
ON public.appointment_waitlist 
FOR DELETE 
USING (auth.uid() = physician_id);

-- Trigger for updated_at on waitlist
CREATE TRIGGER update_appointment_waitlist_updated_at
BEFORE UPDATE ON public.appointment_waitlist
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();