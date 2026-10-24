-- Fixes a real bug found only by actually booting the server against a real
-- database with ENFORCE_DATABASE_RLS=true (the recommended default —
-- server/README.md, docs/migration-to-standalone-postgres.md): registration
-- and login failed outright with "new row violates row-level security policy
-- for table login_attempts".
--
-- 0002_auth_server_tables.sql enabled RLS on login_attempts, refresh_tokens,
-- and one_time_tokens with no policies at all, on the assumption that the
-- connecting role would be a true BYPASSRLS role, the way previous hosted database platform's
-- service_role literally is at the platform level. But the whole point of
-- ENFORCE_DATABASE_RLS=true is that the API server connects as a normal,
-- non-BYPASSRLS role (db.ts's withActor()/withoutActor() — see that file's
-- comment on why) so that RLS on the *domain* tables acts as a real backstop.
-- RLS-enabled-with-no-policies denies everyone but the owner and BYPASSRLS
-- roles, so under the recommended configuration the server locked itself out
-- of its own session-management tables. auth.uid() is NULL throughout these
-- code paths besides (they run via withoutActor(), before any actor claims
-- exist), so no auth.uid()-based policy could have scoped them meaningfully
-- even if written.
--
-- These three tables are never reached through the generic /data/:table API —
-- they are absent from authz/policies.ts's registry, and isTableExposed()
-- 403s anything not listed there. That check, not RLS, is what already
-- prevents end-user access to them. RLS here was redundant with it and, under
-- the recommended non-BYPASSRLS configuration, actively broke the one
-- legitimate access path. Ordinary GRANTs to the application's own database
-- role are the correct and sufficient control for tables no per-request actor
-- ever touches.

ALTER TABLE public.login_attempts  DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.refresh_tokens  DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.one_time_tokens DISABLE ROW LEVEL SECURITY;
