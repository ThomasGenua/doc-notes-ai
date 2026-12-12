CREATE FUNCTION private.audit_practice_country_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO public.audit_logs (actor_id, physician_id, action, table_name, record_id, old_values, new_values)
  VALUES (auth.uid(), auth.uid(), 'update', 'practices', NEW.id,
          jsonb_build_object('country', OLD.country), jsonb_build_object('country', NEW.country));
  RETURN NEW;
END;
$$;

CREATE TRIGGER audit_practice_country_change AFTER UPDATE OF country ON public.practices
FOR EACH ROW WHEN (OLD.country IS DISTINCT FROM NEW.country)
EXECUTE FUNCTION private.audit_practice_country_change();
