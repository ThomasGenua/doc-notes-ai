-- A record of when the scheduled jobs actually ran.
--
-- Issue #16: the backup scripts are drill-verified and nothing runs them, and
-- the encounter-audio purge endpoint exists with no caller. Both failures share
-- a shape — a system with no backups looks exactly like a system with backups,
-- and a retention policy nothing enforces looks exactly like one that is
-- working, right up until someone needs the answer.
--
-- This table is what makes the difference visible. Every scheduled job records
-- a row when it runs, and anything that has not run recently can be reported as
-- stale rather than assumed healthy. The jobs that this repository cannot
-- schedule for itself — the backup, the periodic restore drill, both of which
-- need infrastructure that does not exist yet — are still listed as
-- expectations in server/src/cron/jobs.ts, so their absence shows up as an
-- overdue job instead of as silence.

CREATE TABLE IF NOT EXISTS public.scheduled_job_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Matches a key in server/src/cron/jobs.ts. Free text rather than an enum
    -- so an operator's own script can record itself without a migration.
    job text NOT NULL,
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    -- 'success' | 'failure'. Failures are recorded, not just successes: a job
    -- failing every night is a different problem from one nothing calls, and a
    -- table that only holds successes cannot tell them apart.
    outcome text CHECK (outcome IN ('success', 'failure')),
    -- What the run did — rows purged, bytes dumped. Shape is the job's own
    -- business; it exists so "it ran" can be distinguished from "it ran and did
    -- something".
    detail jsonb NOT NULL DEFAULT '{}'::jsonb,
    error text
);

COMMENT ON TABLE public.scheduled_job_runs IS
  'When each scheduled job last ran and what happened. Read by GET /cron/status so an overdue backup or retention purge is detectable rather than silent.';

CREATE INDEX IF NOT EXISTS idx_scheduled_job_runs_job
  ON public.scheduled_job_runs (job, started_at DESC);

-- Operational data, reachable only by the operator.
--
-- RLS with a deliberately false policy rather than no policy at all. The two
-- are equivalent to Postgres, but server/migrations/0005_grant_sweep.sql runs
-- AFTER every migration in this directory and grants SELECT/INSERT/UPDATE/
-- DELETE on every public table to `authenticated`, so a new table is exposed by
-- default unless something here says otherwise. Saying it with a policy makes
-- the intent legible to the next reader and satisfies the check-schema
-- invariant that an RLS-enabled table must carry at least one policy.
--
-- The status endpoint reads this on adminPool, which bypasses RLS, so the
-- operator still sees everything.
ALTER TABLE public.scheduled_job_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Job runs are not reachable through the data API" ON public.scheduled_job_runs;
CREATE POLICY "Job runs are not reachable through the data API"
    ON public.scheduled_job_runs FOR SELECT
    TO authenticated USING (false);

GRANT ALL ON public.scheduled_job_runs TO service_role;

-- Jobs run outside this codebase — backup.sh on the database host, the restore
-- drill — record themselves through this rather than by INSERTing directly, so
-- a shell script does not have to know the table's shape and a column added
-- later does not break somebody's crontab.
--
-- SECURITY DEFINER with a REVOKE below: the point is that backup.sh can connect
-- as a limited role and still record, not that anyone can write history.
CREATE OR REPLACE FUNCTION public.record_job_run(
  p_job      text,
  p_outcome  text,
  p_detail   jsonb DEFAULT '{}'::jsonb,
  p_error    text DEFAULT NULL,
  p_started  timestamptz DEFAULT NULL
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  IF p_outcome NOT IN ('success', 'failure') THEN
    RAISE EXCEPTION 'record_job_run: outcome must be success or failure, got %', p_outcome;
  END IF;

  INSERT INTO public.scheduled_job_runs (job, started_at, finished_at, outcome, detail, error)
  VALUES (p_job, COALESCE(p_started, now()), now(), p_outcome, COALESCE(p_detail, '{}'::jsonb), p_error)
  RETURNING id INTO v_id;

  RETURN v_id;
END $$;

REVOKE EXECUTE ON FUNCTION public.record_job_run(text, text, jsonb, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_job_run(text, text, jsonb, text, timestamptz)
  TO service_role;
