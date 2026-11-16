-- Ported from origin/main 0031_two_factor_columns_guarded.sql (fdc263ec, #180).
--
-- Two-factor settings can only be changed by the code that checks a second
-- factor, and a TOTP code can be used once.
--
-- THE HOLE. profiles is writable by its owner through the data API (the
-- registry gives it an update policy so a clinician can edit their name and
-- specialty), and nothing limited which columns. A single
--
--   PATCH /data/profiles?user_id=eq.<me>   {"two_factor_enabled": false}
--
-- turned two-factor off with no code, and {"backup_codes": ["AAAA-AAAA"]}
-- replaced the account's backup codes with ones the caller chose. That undoes
-- the rules the 2FA routes enforce: disabling asks for a current code,
-- regenerating asks for one, and a password change or an account deletion asks
-- for a second factor. Anyone holding an access token (a stolen session, script
-- injected into the page) could strip the account's protection first and then
-- do the rest. Verified against a running API before this migration.
--
-- THE GUARD. A row-level trigger, so it holds whichever route reaches the
-- table. It refuses a change to the protected columns when the statement runs
-- for a signed-in actor (auth.uid() is set) and the transaction has not said it
-- is the 2FA code. Server code that legitimately writes them under an actor
-- (auth/two-factor.ts) sets app.two_factor_write for its own transaction, which
-- a client cannot do: the data API builds its SQL from an allowlist and has no
-- way to run set_config. Work with no actor (login, password change and
-- account deletion, which run without one; migrations; operator scripts) is
-- unaffected.
--
-- With ENFORCE_DATABASE_RLS=false there are no claims, auth.uid() is null
-- everywhere and the guard is idle. That mode turns every row policy off by
-- design and is not for production.
--
-- REPLAY. RFC 6238 section 5.2: a verifier must not accept a second attempt at
-- a code after one has been accepted. two_factor_last_step holds the last
-- accepted time-step counter; a code is accepted only for a later one, claimed
-- with a conditional UPDATE so two concurrent requests cannot both win. It is
-- one of the guarded columns, or a client could reset it and replay a code.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS two_factor_last_step bigint;

COMMENT ON COLUMN public.profiles.two_factor_last_step IS
  'The TOTP time-step counter of the last code accepted for this account (RFC 6238 5.2). A code is accepted only for a later step. Written by the 2FA code paths only. Readable like any profile column: a step counter is not a secret.';

CREATE OR REPLACE FUNCTION public.profiles_guard_two_factor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR COALESCE(current_setting('app.two_factor_write', true), '') = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.two_factor_enabled IS TRUE
       OR NEW.two_factor_secret IS NOT NULL
       OR NEW.backup_codes IS NOT NULL
       OR NEW.two_factor_last_step IS NOT NULL THEN
      RAISE EXCEPTION 'Two-factor settings are changed from the Security screen'
        USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.two_factor_enabled IS DISTINCT FROM OLD.two_factor_enabled
     OR NEW.two_factor_secret IS DISTINCT FROM OLD.two_factor_secret
     OR NEW.backup_codes IS DISTINCT FROM OLD.backup_codes
     OR NEW.two_factor_last_step IS DISTINCT FROM OLD.two_factor_last_step THEN
    RAISE EXCEPTION 'Two-factor settings are changed from the Security screen'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_guard_two_factor ON public.profiles;
CREATE TRIGGER profiles_guard_two_factor
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.profiles_guard_two_factor();
