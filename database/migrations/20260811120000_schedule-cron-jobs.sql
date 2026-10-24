-- Scheduling for the cron edge functions.
--
-- pg_cron and pg_net were enabled in 20260523015437 and then never used: there
-- is no cron.schedule() call anywhere in the other 61 migrations. All three
-- cron functions have therefore never run in any environment. docs/audit-trail.md
-- says "Scheduling is external to this repository", which was true, but nothing
-- external existed either.
--
-- The one that matters is cron-purge-encounter-audio. It is the only mechanism
-- that deletes encounter recordings — the patient's own voice, the most
-- identifying artefact the scribe produces — once a physician's retention
-- period has passed. A retention setting that nothing enforces is not a
-- retention policy; it is a checkbox that reads as one, which is worse than
-- not offering it, because the settings page tells the clinician their
-- recordings are being deleted after N days and they are not.
--
-- Requires two secrets in previous hosted database platform Vault before the job can do anything. They
-- are not in this file and must never be: a migration is committed to git, and
-- CRON_SECRET is the only thing standing between the public internet and a
-- service-role endpoint that deletes PHI.
--
--   select vault.create_secret('https://<ref>.platform.co', 'project_url');
--   select vault.create_secret('<the CRON_SECRET set on the functions>', 'cron_secret');
--
-- Until those exist the job runs, fails loudly, and records the reason in
-- cron.job_run_details. That is deliberate — a silent no-op is exactly the
-- failure this migration exists to end.

-- Reads the two secrets, posts to the named function, and returns the pg_net
-- request id. Raising rather than returning null on a missing secret is the
-- point: cron swallows a null, but an exception lands in
-- cron.job_run_details.return_message where an operator can see it.
--
-- SECURITY DEFINER because vault.decrypted_secrets is owned by the platform
-- and the cron job runs as postgres; the function takes no user input beyond a
-- function name supplied by the schedule below, and is revoked from every
-- client role at the bottom of this file.
CREATE OR REPLACE FUNCTION private.invoke_cron_function(fn text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, public, extensions, net, pg_catalog
AS $$
DECLARE
  base_url text;
  secret   text;
  request_id bigint;
BEGIN
  SELECT decrypted_secret INTO base_url
    FROM vault.decrypted_secrets WHERE name = 'project_url';
  SELECT decrypted_secret INTO secret
    FROM vault.decrypted_secrets WHERE name = 'cron_secret';

  IF base_url IS NULL OR secret IS NULL THEN
    RAISE EXCEPTION
      'Cron invocation of % skipped: vault secrets project_url and/or cron_secret are not set. See migration 20260811120000.', fn;
  END IF;

  SELECT http_post(
    url     := rtrim(base_url, '/') || '/functions/v1/' || fn,
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-cron-secret', secret
               ),
    body    := '{}'::jsonb,
    -- Longer than the default: the purge walks up to 500 recordings and
    -- deletes each from storage, so a backlog run is not instant.
    timeout_milliseconds := 120000
  ) INTO request_id;

  RETURN request_id;
END;
$$;

COMMENT ON FUNCTION private.invoke_cron_function(text) IS
  'Posts to a cron edge function with the CRON_SECRET header, reading project_url and cron_secret from Vault. Raises if either is unset.';

-- Nothing that reaches a client should be able to trigger a service-role
-- endpoint. Only the cron runner (postgres) calls this.
REVOKE ALL ON FUNCTION private.invoke_cron_function(text) FROM PUBLIC, anon, authenticated;

-- Idempotent: re-running this migration must not stack duplicate schedules.
-- cron.unschedule throws if the job is absent, so the existence check is not
-- optional.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-encounter-audio') THEN
    PERFORM cron.unschedule('purge-encounter-audio');
  END IF;
END;
$$;

-- 03:20 UTC daily. Off-peak for Canadian clinics in every province, and
-- deliberately not on the hour: pg_cron fires everything scheduled for a given
-- minute at once, and :00 is where every other job in every other system also
-- lands.
--
-- Daily is the right granularity. The retention period is expressed in whole
-- days, so running more often would delete nothing extra, and running less
-- often would mean a recording outlives its period by up to a week.
SELECT cron.schedule(
  'purge-encounter-audio',
  '20 3 * * *',
  $$SELECT private.invoke_cron_function('cron-purge-encounter-audio')$$
);

-- cron-briefs and cron-triage are deliberately NOT scheduled here.
--
-- Both send chart content to the AI subprocessor on every run, which for
-- Canadian customers means PHI is processed outside Canada. Turning that into
-- a recurring, unattended transfer is a decision for whoever holds the
-- custodian obligation, not something a migration should switch on as a side
-- effect of being applied — and each run also fans out across patients at a
-- per-call cost nobody has opted into.
--
-- The plumbing is here when that decision is made. Uncomment, having first
-- confirmed the disclosure posture is what you intend:
--
--   SELECT cron.schedule('pre-chart-briefs', '0 10 * * 1-5',
--     $$SELECT private.invoke_cron_function('cron-briefs')$$);
--
--   SELECT cron.schedule('triage-portal-messages', '*/30 * * * *',
--     $$SELECT private.invoke_cron_function('cron-triage')$$);
