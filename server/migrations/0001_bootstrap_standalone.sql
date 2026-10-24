-- Bootstrap for a standalone Postgres with no previous hosted database platform behind it.
--
-- The 64 migrations under database/migrations were written against a previous hosted database platform
-- database, so they assume objects the platform provides rather than the
-- schema: an `auth` schema with `auth.uid()` and `auth.users`, the three
-- PostgREST roles, and a handful of extensions. On a plain Postgres none of
-- that exists and the very first migration fails.
--
-- This file supplies exactly those assumptions and nothing else. It must run
-- before any platform/ migration — hence 0001. (server/migrations previously
-- started at 0002, because when it was written the schema was expected to
-- arrive by pg_dump from a live previous hosted database platform project. There is no such project, so
-- the schema is now built from the migrations themselves and this file is the
-- missing floor beneath them.)

-- ---------------------------------------------------------------------------
-- 1. PostgREST roles
-- ---------------------------------------------------------------------------
-- 152 GRANTs target `authenticated`, 22 target `service_role`, and the RLS
-- policies are written `TO authenticated`. A policy naming a role that does not
-- exist is an error, so these must be present before any of them are created.
--
-- These come FIRST, before any GRANT in this file. They used to sit in section
-- 2, after the extensions schema was created and granted to them, which meant
-- this file could not run on a cluster where the roles did not already exist:
--
--     ERROR: role "anon" does not exist
--
-- That went unnoticed for the whole standalone migration because Postgres roles
-- are cluster-wide, not per-database. Every "fresh database" this was tested
-- against was a new database on a cluster that had already run an earlier
-- version of this file, so the roles were always sitting there. The first
-- genuinely empty cluster it ever met was the CI job added to catch exactly
-- this, on its first run.
--
-- NOLOGIN on all three: nothing connects as them. The API server connects as
-- its own login role and assumes one of these with SET LOCAL ROLE per
-- transaction, alongside the request.jwt.claims GUC that auth.uid() reads.
--
-- The role running the migrations needs CREATEROLE (or superuser) for this
-- block, on a cluster where these roles do not already exist. A deployment
-- that would rather create them by hand can do so before migrating, and this
-- block becomes a no-op.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    -- BYPASSRLS mirrors previous hosted database platform's service_role. It is what the server uses
    -- for the operations that have no actor to scope by — login, registration,
    -- password reset, account deletion, cron — where there is no auth.uid()
    -- yet and every RLS policy would therefore deny.
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Extensions
-- ---------------------------------------------------------------------------
-- previous hosted database platform installs extensions into a dedicated `extensions` schema and
-- 20260523015437 says `WITH SCHEMA extensions`, so the schema has to exist
-- before that migration runs or it fails on a stock server where extensions
-- default to public.
CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role;

-- pgcrypto for gen_random_uuid(), used as the default on 85 primary keys.
-- Postgres 13+ has gen_random_uuid() built in, but the extension is harmless
-- and keeps this working on older servers.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- citext for case-insensitive email comparison.
CREATE EXTENSION IF NOT EXISTS citext;

-- pg_cron and pg_net are referenced by 20260523015437 and by the purge
-- schedule in 20260811120000. Both are optional here: they ship with previous hosted database platform
-- and with most managed Postgres providers, but not with a stock server, and
-- the scheduling migration is the only thing that needs them. Created inside a
-- DO block so a server without them still gets a complete schema rather than
-- failing on the extension line — the purge job then simply has nothing to run
-- it, which is the situation that already existed and is logged loudly at
-- cutover rather than discovered later.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'pg_cron unavailable (%). The encounter-audio purge will not be scheduled; see database/migrations/20260811120000_schedule-cron-jobs.sql', SQLERRM;
END $$;

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_net;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'pg_net unavailable (%). Scheduled jobs cannot call edge functions over HTTP.', SQLERRM;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Privileges on public
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Table privileges. previous hosted database platform grants these at the platform level, outside the
-- migrations, so every migration here assumes `authenticated` can already
-- reach a table it creates and none of them says so. Without this, RLS is
-- never consulted: the grant check runs first and every query dies on
-- "permission denied for table" before a policy is evaluated.
--
-- Default privileges rather than a blanket grant, because the tables do not
-- exist yet — this file runs before all 64 of them. They apply to objects
-- created by the role running the migrations, which is why 0005 sweeps
-- afterwards for anything created by a different role.
--
-- Deliberately NOT granted to `anon`, which is where this diverges from
-- previous hosted database platform. previous hosted database platform grants anon the same access and relies wholly on RLS to
-- hold it back. Zero of the 356 policies here name `anon`, and the standalone
-- server never assumes that role — it connects as its own login role and
-- assumes `authenticated`. An unauthenticated connection therefore has no path
-- to a table at all, rather than one path guarded by a single policy check.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The auth schema
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

-- auth.users. 51 references across the migrations, mostly FKs on physician_id.
--
-- Migration 20260729120000 (Phase 1 of the standalone migration) already
-- repointed the 18 FKs that mattered onto public.users and made public.users
-- the system of record. This table therefore exists to satisfy the migrations
-- written before that one, which still name auth.users and would otherwise
-- fail to create their constraints. It is deliberately minimal: GoTrue's real
-- table has thirty-odd columns of provider state that nothing here reads.
--
-- The standalone server writes public.users, never this. Kept in sync by the
-- trigger below so the older FKs stay satisfiable.
-- The column set is not arbitrary: 20260729120000 backfills public.users from
-- this table by name (id, email, encrypted_password, email_confirmed_at,
-- last_sign_in_at, raw_user_meta_data, created_at, updated_at), so anything
-- missing fails that migration. It mirrors the subset of GoTrue's schema that
-- migration actually reads, and nothing more — the real table carries thirty-odd
-- further columns of provider and recovery-token state that nothing here
-- touches.
--
-- On a standalone deployment this starts empty and stays empty: the backfill
-- copies zero rows, which is correct, because there is no previous hosted database platform project to
-- have accounts in. public.users is the system of record from the first
-- registration onward.
CREATE TABLE IF NOT EXISTS auth.users (
  id                 uuid PRIMARY KEY,
  email              text,
  encrypted_password text,
  email_confirmed_at timestamptz,
  last_sign_in_at    timestamptz,
  raw_user_meta_data jsonb DEFAULT '{}'::jsonb,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz
);

-- ---------------------------------------------------------------------------
-- 4. auth.uid()
-- ---------------------------------------------------------------------------
-- The single thing keeping all 356 RLS policies working once PostgREST is out
-- of the picture. Definition taken verbatim from the reviewed one recorded in
-- database/migrations/20260729120000_application-owned-auth.sql.
--
-- It reads a per-transaction GUC. The server sets it inside withActor():
--   SET LOCAL request.jwt.claims = '{"sub":"<user-id>","role":"authenticated"}'
--
-- STABLE, not IMMUTABLE: the value changes between transactions, and marking it
-- immutable would let the planner cache one user's id into a policy.
--
-- The `true` argument to current_setting suppresses the error when the GUC is
-- unset, returning NULL instead — which is what must happen on an actor-less
-- connection, because a policy comparing against NULL denies rather than
-- matching some arbitrary row.
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $fn$
  SELECT NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
$fn$;

GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

-- auth.role(), used by a small number of policies that check the claim rather
-- than the subject.
CREATE OR REPLACE FUNCTION auth.role() RETURNS text
LANGUAGE sql STABLE AS $fn$
  SELECT NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '')
$fn$;

GRANT EXECUTE ON FUNCTION auth.role() TO anon, authenticated, service_role;

-- auth.email(), same shape. Present because policies elsewhere in the previous hosted database platform
-- ecosystem commonly use it and its absence is a confusing runtime failure
-- rather than a migration-time one.
CREATE OR REPLACE FUNCTION auth.email() RETURNS text
LANGUAGE sql STABLE AS $fn$
  SELECT NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'email', '')
$fn$;

GRANT EXECUTE ON FUNCTION auth.email() TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. The storage schema
-- ---------------------------------------------------------------------------
-- previous hosted database platform Storage provides storage.buckets, storage.objects and
-- storage.foldername(). One migration (20260102155727) inserts the
-- patient-documents bucket and defines four RLS policies on storage.objects
-- that scope access by the first path segment.
--
-- The standalone server does not use previous hosted database platform Storage. server/src/storage
-- issues presigned S3 URLs against a private bucket, and enforces the same rule
-- in application code: ownsKey() at routes.ts:105 requires the first path
-- segment of the key to equal the caller's user id exactly, rejects `..` and
-- rejects absolute paths. Keys are server-generated as `<userId>/<uuid><ext>`;
-- a client-supplied filename never becomes a key.
--
-- These objects therefore exist only so the migration applies unmodified. They
-- hold no rows and nothing reads them. They are kept rather than the migration
-- edited because the platform/ migrations are the schema's source of truth and
-- rewriting history to suit the new host is how the two quietly diverge.
CREATE SCHEMA IF NOT EXISTS storage;
GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS storage.buckets (
  id     text PRIMARY KEY,
  name   text NOT NULL,
  public boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS storage.objects (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id  text REFERENCES storage.buckets(id),
  name       text NOT NULL,
  owner      uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

-- Splits an object key on '/' the way previous hosted database platform's does, so the four policies in
-- 20260102155727 — which index [1] to get the owning user id — create and mean
-- what they meant there.
CREATE OR REPLACE FUNCTION storage.foldername(name text) RETURNS text[]
LANGUAGE sql IMMUTABLE AS $fn$
  SELECT string_to_array(name, '/')
$fn$;

GRANT EXECUTE ON FUNCTION storage.foldername(text) TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Realtime
-- ---------------------------------------------------------------------------
-- previous hosted database platform Realtime works by logical replication: tables are added to the
-- `gptdoc_realtime` publication and a separate service tails the WAL. Four
-- migrations add appointments, clinical_alerts, tasks and lab_orders to it, and
-- one puts RLS on realtime.messages so a physician can only subscribe to their
-- own topic.
--
-- The standalone server does none of that. server/src/realtime holds a
-- WebSocket endpoint fed by LISTEN/NOTIFY, with the triggers in
-- server/migrations/0003_realtime_notify_triggers.sql, and the per-physician
-- scoping is done in application code when a socket subscribes.
--
-- The publication is created empty so the four ALTER PUBLICATION statements
-- succeed. It costs nothing when no subscriber exists: Postgres only does the
-- extra work when something actually connects for logical replication.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'gptdoc_realtime') THEN
    CREATE PUBLICATION gptdoc_realtime;
  END IF;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE WARNING 'Could not create publication gptdoc_realtime (%). Migrations that ALTER it will fail; run migrations as a superuser.', SQLERRM;
END $$;

CREATE SCHEMA IF NOT EXISTS realtime;
GRANT USAGE ON SCHEMA realtime TO anon, authenticated, service_role;

-- realtime.messages and realtime.topic() exist so 20260605123933 can attach its
-- two policies. Inert here for the same reason as the storage objects: nothing
-- writes this table, and the rule it encodes — a physician may only subscribe
-- to the topic ending in their own user id — is enforced by the WebSocket
-- handler instead.
CREATE TABLE IF NOT EXISTS realtime.messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic      text NOT NULL,
  extension  text,
  payload    jsonb,
  inserted_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION realtime.topic() RETURNS text
LANGUAGE sql STABLE AS $fn$
  SELECT NULLIF(current_setting('realtime.topic', true), '')
$fn$;

GRANT EXECUTE ON FUNCTION realtime.topic() TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Keeping auth.users satisfiable
-- ---------------------------------------------------------------------------
-- public.users is created later, by 20260729120000. This trigger is installed
-- by that migration's successor rather than here; what this file guarantees is
-- only that auth.users exists so the pre-decoupling FKs can be created at all.
--
-- Recorded here because it is the non-obvious half: after cutover, a row
-- inserted into public.users must also appear in auth.users or any surviving
-- FK against auth.users(id) rejects it. server/migrations/0005 installs that
-- trigger, once public.users exists to hang it on.
