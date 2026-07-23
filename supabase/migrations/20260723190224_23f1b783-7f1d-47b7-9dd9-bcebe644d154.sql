
-- Add transcript/approval flow to patient_notes
ALTER TABLE public.patient_notes
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS transcript text,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS regenerated_at timestamptz;

-- Backfill existing rows to 'approved' so history stays visible
UPDATE public.patient_notes SET status = 'approved' WHERE status = 'draft';

-- Validation trigger (CHECK-style but time-independent)
CREATE OR REPLACE FUNCTION public.patient_notes_validate_status()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status NOT IN ('draft','transcript_pending','soap_pending','approved','rejected') THEN
    RAISE EXCEPTION 'invalid note status: %', NEW.status;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS patient_notes_status_check ON public.patient_notes;
CREATE TRIGGER patient_notes_status_check
  BEFORE INSERT OR UPDATE ON public.patient_notes
  FOR EACH ROW EXECUTE FUNCTION public.patient_notes_validate_status();

-- Identity verification flag for the soft cap gate
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS identity_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS identity_verified_at timestamptz;
