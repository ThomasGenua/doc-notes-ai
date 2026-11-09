-- Lets a doctor mark one of their own fee schedule codes as the code to
-- suggest for a service (e-consult, group visit). Used where the province has
-- no published default (BC e-consult, AB/QC group visits) and to override the
-- default with the doctor's own choice. Nullable: existing rows suggest nothing.
ALTER TABLE public.fee_schedules
  ADD COLUMN service_key text NULL CHECK (service_key IN ('econsult', 'group_visit'));
