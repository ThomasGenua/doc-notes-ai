-- `/ops/status` groups recent failures without exposing their addresses.
-- login_attempts is created in server/0002, after all platform migrations, so
-- this index belongs in the server sequence rather than the clinic-day
-- platform migration.
CREATE INDEX IF NOT EXISTS login_attempts_failed_time_address_idx
  ON public.login_attempts (created_at DESC, ip_address)
  WHERE succeeded = false;
