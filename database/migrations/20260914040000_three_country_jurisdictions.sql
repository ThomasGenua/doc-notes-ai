-- Align the persisted jurisdiction model with doctor registration, which
-- supports Canada, the United Kingdom and the United States.

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_country_check;

ALTER TABLE public.profiles
  ALTER COLUMN country SET DEFAULT 'CA',
  ADD CONSTRAINT profiles_country_check
    CHECK (country IS NULL OR country IN ('CA', 'GB', 'US'));

ALTER TABLE public.practices
  DROP CONSTRAINT IF EXISTS practices_country_check,
  DROP CONSTRAINT IF EXISTS practices_currency_check;

ALTER TABLE public.practices
  ADD CONSTRAINT practices_country_check
    CHECK (country IN ('CA', 'GB', 'US')),
  ADD CONSTRAINT practices_currency_check
    CHECK (currency IN ('CAD', 'GBP', 'USD'));

-- Existing country rows were created while the dependent fields all had
-- Canadian defaults. Normalize them before enforcing the same rule for new
-- and changed practices.
UPDATE public.practices
   SET currency = CASE country WHEN 'US' THEN 'USD' WHEN 'GB' THEN 'GBP' ELSE 'CAD' END,
       diagnosis_system = CASE country WHEN 'US' THEN 'ICD-10-CM' WHEN 'GB' THEN 'ICD-10' ELSE 'ICD-10-CA' END,
       procedure_system = CASE country WHEN 'US' THEN 'CPT / HCPCS' WHEN 'GB' THEN 'SNOMED CT / OPCS-4' ELSE 'Provincial fee schedule' END;

CREATE OR REPLACE FUNCTION public.apply_practice_jurisdiction()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  CASE NEW.country
    WHEN 'US' THEN
      NEW.currency := 'USD';
      NEW.diagnosis_system := 'ICD-10-CM';
      NEW.procedure_system := 'CPT / HCPCS';
    WHEN 'GB' THEN
      NEW.currency := 'GBP';
      NEW.diagnosis_system := 'ICD-10';
      NEW.procedure_system := 'SNOMED CT / OPCS-4';
    ELSE
      NEW.currency := 'CAD';
      NEW.diagnosis_system := 'ICD-10-CA';
      NEW.procedure_system := 'Provincial fee schedule';
  END CASE;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS apply_practice_jurisdiction ON public.practices;
CREATE TRIGGER apply_practice_jurisdiction
BEFORE INSERT OR UPDATE OF country ON public.practices
FOR EACH ROW EXECUTE FUNCTION public.apply_practice_jurisdiction();

COMMENT ON FUNCTION public.apply_practice_jurisdiction() IS
  'Keeps country-dependent currency and coding-system fields internally consistent for CA, GB and US practices.';
