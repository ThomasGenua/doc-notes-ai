ALTER TABLE public.rpm_enrollments
  ADD COLUMN IF NOT EXISTS total_care_minutes integer NOT NULL DEFAULT 0;