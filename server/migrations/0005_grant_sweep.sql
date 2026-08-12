-- Grants sweep. Runs last, after every table exists.
--
-- 0001 sets default privileges so that tables created afterwards are reachable
-- by `authenticated` and `service_role`. That covers the normal case, but
-- default privileges are recorded per creating role: they apply only to objects
-- created by the role that ran the ALTER. If migrations are ever run as one
-- role and the earlier ones had already been applied by another — a restore, a
-- partially-migrated database, a deployment where the migration user changed —
-- some tables would carry no grant and every query against them would fail on
-- "permission denied" before RLS was ever consulted.
--
-- Sweeping explicitly at the end makes the outcome independent of who created
-- what. It is idempotent and cheap.
--
-- The privileges are deliberately not ALL: no TRUNCATE, no REFERENCES, no
-- TRIGGER. An application role has no business truncating a clinical table, and
-- RLS does not restrain TRUNCATE at all — a single statement would empty a
-- table regardless of every policy on it.
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind IN ('r', 'p')          -- ordinary and partitioned tables
       AND c.relname <> 'schema_migrations' -- the migration ledger is not application data
  LOOP
    EXECUTE format(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated, service_role', t);
  END LOOP;
END $$;

-- Views are how several screens read joined data; same reasoning.
DO $$
DECLARE
  v text;
BEGIN
  FOR v IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm')
  LOOP
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated, service_role', v);
  END LOOP;
END $$;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;

-- `anon` is granted nothing, here or in 0001. No policy in this schema names
-- it, and the server never assumes it. Left explicit so that a future GRANT to
-- anon is a visible decision rather than a default nobody chose.
