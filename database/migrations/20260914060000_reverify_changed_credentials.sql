-- A professional verification applies to the credential values that were
-- reviewed, not permanently to the account. If those values change, move a
-- verified doctor back into a short re-verification window at the database
-- boundary so no API or client can bypass the rule.

CREATE OR REPLACE FUNCTION public.require_reverification_after_credential_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE changed_rows integer := 0;
BEGIN
  IF OLD.country IS DISTINCT FROM NEW.country
     OR OLD.province IS DISTINCT FROM NEW.province
     OR OLD.licensing_college IS DISTINCT FROM NEW.licensing_college
     OR OLD.license_number IS DISTINCT FROM NEW.license_number THEN

    UPDATE public.users
       SET professional_verification_status = 'pending',
           professional_verified_at = NULL,
           professional_verification_notes = NULL,
           professional_verification_deadline = now() + interval '5 days',
           updated_at = now()
     WHERE id = NEW.user_id
       AND platform_role = 'doctor'
       AND professional_verification_status = 'verified';

    GET DIAGNOSTICS changed_rows = ROW_COUNT;

    IF changed_rows = 1 THEN
      INSERT INTO public.platform_audit_events
        (actor_user_id,event_type,target_type,target_id,outcome,detail)
      VALUES
        (auth.uid(),'PROFESSIONAL_CREDENTIALS_CHANGED','user',NEW.user_id,'success',
         '{"verification_reset":true}'::jsonb);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS require_reverification_after_credential_change ON public.profiles;
CREATE TRIGGER require_reverification_after_credential_change
AFTER UPDATE OF country,province,licensing_college,license_number ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.require_reverification_after_credential_change();

REVOKE ALL ON FUNCTION public.require_reverification_after_credential_change() FROM PUBLIC;

COMMENT ON FUNCTION public.require_reverification_after_credential_change() IS
  'Invalidates a doctor verification when the reviewed professional credential changes.';
