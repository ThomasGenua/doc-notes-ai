-- Additive: lightweight patient/reference for consultation-first V1.
-- Does not create a full patient management schema.
ALTER TABLE public.patients
  ADD COLUMN IF NOT EXISTS external_reference text;

COMMENT ON COLUMN public.patients.external_reference IS
  'Optional clinic/MRN/chart reference supplied when starting a consultation; not a full chart identifier system.';
