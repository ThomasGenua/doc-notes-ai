CREATE FUNCTION private.valid_npi(value text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT CASE WHEN value ~ '^[0-9]{10}$' THEN
    (24 + (SELECT sum(CASE WHEN digit > 9 THEN digit - 9 ELSE digit END)
             FROM (SELECT substr(value,i,1)::int * CASE WHEN i % 2 = 1 THEN 2 ELSE 1 END AS digit
                   FROM generate_series(1,10) i) digits)) % 10 = 0 ELSE false END
$$;
ALTER TABLE public.profiles ADD COLUMN individual_npi text CHECK (private.valid_npi(individual_npi));
ALTER TABLE public.practices ADD COLUMN taxonomy_code text CHECK (taxonomy_code ~ '^[A-Z0-9]{10}$');
ALTER TABLE public.patients
  ADD COLUMN us_state text CHECK (us_state = ANY(string_to_array('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI AA AE AP',' '))),
  ADD COLUMN us_zip text CHECK (us_zip ~ '^[0-9]{5}(-[0-9]{4})?$');

-- Validate new US entries without blocking unrelated edits to legacy identifiers.
CREATE FUNCTION private.check_us_practice_identifiers() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.country = 'US' THEN
    IF (TG_OP = 'INSERT' OR NEW.npi IS DISTINCT FROM OLD.npi) AND NEW.npi IS NOT NULL AND NOT private.valid_npi(NEW.npi) THEN
      RAISE EXCEPTION 'Invalid organizational NPI' USING ERRCODE='23514';
    END IF;
    IF (TG_OP = 'INSERT' OR NEW.tax_id IS DISTINCT FROM OLD.tax_id) AND NEW.tax_id IS NOT NULL AND NEW.tax_id !~ '^[0-9]{2}-?[0-9]{7}$' THEN
      RAISE EXCEPTION 'Invalid EIN' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER check_us_practice_identifiers BEFORE INSERT OR UPDATE OF npi,tax_id ON public.practices
FOR EACH ROW EXECUTE FUNCTION private.check_us_practice_identifiers();
