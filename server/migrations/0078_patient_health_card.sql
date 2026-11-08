-- A chart keeps the patient's provincial health card number and the province
-- that issued it. The format is checked in the browser (src/lib/healthCard.ts)
-- to catch typos; the database only bounds the shape so a pasted page or a
-- script cannot land here. Coverage itself is never inferred from this value.
ALTER TABLE public.patients
  ADD COLUMN IF NOT EXISTS health_card_number text,
  ADD COLUMN IF NOT EXISTS health_card_province text;

ALTER TABLE public.patients DROP CONSTRAINT IF EXISTS patients_health_card_shape;
ALTER TABLE public.patients ADD CONSTRAINT patients_health_card_shape
  CHECK (health_card_number IS NULL OR health_card_number ~ '^[A-Z0-9]{6,14}$');

ALTER TABLE public.patients DROP CONSTRAINT IF EXISTS patients_health_card_province;
ALTER TABLE public.patients ADD CONSTRAINT patients_health_card_province
  CHECK (health_card_province IS NULL OR health_card_province IN
    ('ON','BC','AB','QC','MB','SK','NS','NB','NL','PE','YT','NT','NU'));
