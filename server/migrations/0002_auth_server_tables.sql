-- Tables the API server owns. Applied to the standalone database (and to a
-- Supabase replica during phase 2 development). public.users itself is created
-- by supabase/migrations/20260729120000_decouple_from_supabase_auth.sql, which
-- runs first and while the app is still live.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Refresh tokens
-- ---------------------------------------------------------------------------
-- Access tokens are short-lived and stateless; the refresh token is the
-- long-lived credential and therefore the thing worth stealing. It rotates on
-- every use, and rotation is tracked in families so a replayed token is
-- detectable: presenting one that has already been exchanged means either an
-- attacker replayed a stolen token or the legitimate client did, and there is
-- no way to tell which. Revoking the whole family is the only safe response.
--
-- Only a SHA-256 of the token is stored. Read access to this table therefore
-- does not yield usable credentials.

CREATE TABLE IF NOT EXISTS public.refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  family_id   UUID NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  issued_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  revoked_at  TIMESTAMPTZ,
  revoked_reason TEXT,
  user_agent  TEXT,
  ip_address  INET
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user   ON public.refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON public.refresh_tokens(family_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_expiry ON public.refresh_tokens(expires_at);

-- The API server reaches this table without an actor, before the caller's
-- identity is established, so RLS is enabled with no policy at all: the
-- BYPASSRLS service role can read it and nothing reachable from the client can.
ALTER TABLE public.refresh_tokens ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- One-time tokens: email verification, password reset, magic link
-- ---------------------------------------------------------------------------
-- Same reasoning: hashed at rest, single use, short expiry. Kept in one table
-- because the lifecycle is identical and the purpose is a discriminator rather
-- than a different shape.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'one_time_token_purpose') THEN
    CREATE TYPE public.one_time_token_purpose AS ENUM (
      'email_verification',
      'password_reset',
      'magic_link'
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.one_time_tokens (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  purpose    public.one_time_token_purpose NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_one_time_tokens_user
  ON public.one_time_tokens(user_id, purpose);
CREATE INDEX IF NOT EXISTS idx_one_time_tokens_expiry
  ON public.one_time_tokens(expires_at);

ALTER TABLE public.one_time_tokens ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Login attempts
-- ---------------------------------------------------------------------------
-- Feeds rate limiting and lockout, and gives the security review in
-- SecuritySettingsView something real to show. Retained separately from
-- audit_logs because failed attempts have no physician to attribute to and
-- would otherwise pollute the per-physician hash chain.

CREATE TABLE IF NOT EXISTS public.login_attempts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email       CITEXT NOT NULL,
  user_id     UUID REFERENCES public.users(id) ON DELETE SET NULL,
  succeeded   BOOLEAN NOT NULL,
  failure_reason TEXT,
  ip_address  INET,
  user_agent  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_login_attempts_email_time
  ON public.login_attempts(email, created_at DESC);

ALTER TABLE public.login_attempts ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Housekeeping
-- ---------------------------------------------------------------------------
-- Expired credentials are not worth keeping. Login attempts are retained for
-- 90 days as a security record. Schedule from the API server or pg_cron.

CREATE OR REPLACE FUNCTION public.purge_expired_auth_artifacts()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM public.refresh_tokens WHERE expires_at < now() - interval '7 days';
  DELETE FROM public.one_time_tokens WHERE expires_at < now() - interval '1 day';
  DELETE FROM public.login_attempts  WHERE created_at < now() - interval '90 days';
$$;
