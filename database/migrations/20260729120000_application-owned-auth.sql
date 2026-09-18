-- Phase 1 of the migration to standalone Postgres.
--
-- Runs ON A PREVIOUS HOSTED PLATFORM, while everything still works. It introduces public.users
-- as the application's own identity table and repoints all 18 foreign keys off
-- auth.users, without changing a single RLS policy or line of application code.
-- GoTrue keeps issuing tokens; auth.uid() still resolves; the app is unaffected.
--
-- Doing it here rather than after the dump matters: it is reversible, verifiable
-- against production traffic, and it means the eventual cutover no longer has to
-- move identity and data at the same time. After this lands, auth.users is
-- referenced by nothing except the sync trigger below, and the public schema can
-- be dumped and restored onto any Postgres on its own.

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. The application's own identity table
-- ---------------------------------------------------------------------------
-- Column shapes deliberately mirror GoTrue's so the backfill is 1:1 and, in
-- particular, so encrypted_password carries over verbatim. GoTrue stores bcrypt,
-- which every mainstream Node auth library can verify — that is what lets the
-- cutover happen without forcing several hundred clinicians to reset passwords.

CREATE TABLE IF NOT EXISTS public.users (
  id                 UUID PRIMARY KEY,
  email              CITEXT UNIQUE NOT NULL,
  encrypted_password TEXT,
  email_confirmed_at TIMESTAMPTZ,
  last_sign_in_at    TIMESTAMPTZ,
  user_metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active          BOOLEAN NOT NULL DEFAULT true,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.users IS
  'Application-owned identity. Mirrors auth.users during the previous hosted database platform transition; becomes authoritative at cutover.';

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

-- Users may read their own row; nothing may write via the API. Writes happen
-- through GoTrue's trigger today and through the API server after cutover,
-- both of which bypass RLS.
DROP POLICY IF EXISTS "Users can view their own user row" ON public.users;
CREATE POLICY "Users can view their own user row"
ON public.users FOR SELECT TO authenticated
USING (id = auth.uid());

-- ---------------------------------------------------------------------------
-- 2. Backfill and keep in sync
-- ---------------------------------------------------------------------------
INSERT INTO public.users (
  id, email, encrypted_password, email_confirmed_at, last_sign_in_at,
  user_metadata, created_at, updated_at
)
SELECT
  u.id,
  u.email,
  u.encrypted_password,
  u.email_confirmed_at,
  u.last_sign_in_at,
  COALESCE(u.raw_user_meta_data, '{}'::jsonb),
  u.created_at,
  COALESCE(u.updated_at, u.created_at)
FROM auth.users u
WHERE u.email IS NOT NULL
ON CONFLICT (id) DO UPDATE SET
  email              = EXCLUDED.email,
  encrypted_password = EXCLUDED.encrypted_password,
  email_confirmed_at = EXCLUDED.email_confirmed_at,
  last_sign_in_at    = EXCLUDED.last_sign_in_at,
  user_metadata      = EXCLUDED.user_metadata,
  updated_at         = EXCLUDED.updated_at;

-- Until cutover GoTrue remains the writer, so mirror its changes across.
-- Dropped in the cutover migration once the API server owns identity.
CREATE OR REPLACE FUNCTION public.sync_auth_user_to_public()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.users WHERE id = OLD.id;
    RETURN OLD;
  END IF;

  INSERT INTO public.users (
    id, email, encrypted_password, email_confirmed_at, last_sign_in_at,
    user_metadata, created_at, updated_at
  ) VALUES (
    NEW.id, NEW.email, NEW.encrypted_password, NEW.email_confirmed_at,
    NEW.last_sign_in_at, COALESCE(NEW.raw_user_meta_data, '{}'::jsonb),
    NEW.created_at, COALESCE(NEW.updated_at, now())
  )
  ON CONFLICT (id) DO UPDATE SET
    email              = EXCLUDED.email,
    encrypted_password = EXCLUDED.encrypted_password,
    email_confirmed_at = EXCLUDED.email_confirmed_at,
    last_sign_in_at    = EXCLUDED.last_sign_in_at,
    user_metadata      = EXCLUDED.user_metadata,
    updated_at         = EXCLUDED.updated_at;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS sync_auth_users ON auth.users;
CREATE TRIGGER sync_auth_users
  AFTER INSERT OR UPDATE OR DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.sync_auth_user_to_public();

-- ---------------------------------------------------------------------------
-- 3. Repoint every foreign key off auth.users
-- ---------------------------------------------------------------------------
-- Discovered from the catalog rather than hardcoded, so a table added between
-- writing and running this is not silently missed. Delete behaviour is carried
-- over from the constraint being replaced — the CASCADE/SET NULL split is
-- deliberate in this schema and must not be flattened.

DO $$
DECLARE
  r          record;
  del_action text;
BEGIN
  FOR r IN
    SELECT
      con.conname,
      rel.relname     AS table_name,
      att.attname     AS column_name,
      con.confdeltype AS del_type
    FROM pg_constraint con
    JOIN pg_class      rel ON rel.oid = con.conrelid
    JOIN pg_namespace  nsp ON nsp.oid = rel.relnamespace
    JOIN pg_class      fre ON fre.oid = con.confrelid
    JOIN pg_namespace  fns ON fns.oid = fre.relnamespace
    JOIN unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute  att ON att.attrelid = rel.oid AND att.attnum = k.attnum
    WHERE con.contype = 'f'
      AND fns.nspname = 'auth'
      AND fre.relname = 'users'
      AND nsp.nspname = 'public'
  LOOP
    del_action := CASE r.del_type
                    WHEN 'c' THEN 'ON DELETE CASCADE'
                    WHEN 'n' THEN 'ON DELETE SET NULL'
                    WHEN 'd' THEN 'ON DELETE SET DEFAULT'
                    WHEN 'r' THEN 'ON DELETE RESTRICT'
                    ELSE ''
                  END;

    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', r.table_name, r.conname);
    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.users(id) %s',
      r.table_name, r.conname, r.column_name, del_action
    );

    RAISE NOTICE 'repointed %.% -> public.users (%)', r.table_name, r.column_name, del_action;
  END LOOP;
END $$;

-- Fails the migration if anything still points at auth.users.
DO $$
DECLARE leftover int;
BEGIN
  SELECT count(*) INTO leftover
  FROM pg_constraint con
  JOIN pg_class     rel ON rel.oid = con.conrelid
  JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
  JOIN pg_class     fre ON fre.oid = con.confrelid
  JOIN pg_namespace fns ON fns.oid = fre.relnamespace
  WHERE con.contype = 'f' AND fns.nspname = 'auth'
    AND fre.relname = 'users' AND nsp.nspname = 'public';

  IF leftover > 0 THEN
    RAISE EXCEPTION 'decouple: % foreign key(s) still reference auth.users', leftover;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Portable auth.uid()
-- ---------------------------------------------------------------------------
-- Not applied here — auth.uid() is previous hosted database platform's while GoTrue is still in front.
-- Recorded so the cutover has an exact, reviewed definition to install on the
-- standalone database, where it is the single thing keeping all 351 RLS
-- policies working:
--
--   CREATE SCHEMA IF NOT EXISTS auth;
--   CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
--   LANGUAGE sql STABLE AS $fn$
--     SELECT NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
--   $fn$;
--
-- The API server sets that GUC per transaction:
--   SET LOCAL request.jwt.claims = '{"sub":"<user-id>","role":"authenticated"}';
--
-- Connecting as a BYPASSRLS role and skipping the SET gives pure application-layer
-- authorization. Connecting as a normal role and setting it keeps RLS enforced
-- underneath the application's own checks. That choice stays open until cutover;
-- see docs/migration-to-standalone-postgres.md.
