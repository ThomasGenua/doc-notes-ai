-- The API role could read and delete every user's session tokens.
--
-- 0004 disabled RLS on refresh_tokens, one_time_tokens and login_attempts,
-- and 0005's sweep then granted SELECT/INSERT/UPDATE/DELETE on every public
-- table to `authenticated` — which gptdoc_api is a member of. So the role the
-- API runs every request as could enumerate or revoke any user's refresh
-- tokens and clear login_attempts, the lockout counter, with only the data
-- API's table denylist standing in the way.
--
-- Every access the server itself makes to these tables runs on the admin
-- connection (withoutActor / adminPool), which owns them and needs no grant.
-- The API role never touches them, and now cannot.
--
-- Lives here rather than in supabase/migrations because the runner applies
-- that directory before this one, and these tables are created by 0002.
--
-- Both roles, not just authenticated: gptdoc_api is granted membership in
-- service_role as well (deploy and CI both do this), so a grant left on
-- service_role is a grant to the API role by another name. Verified on a
-- fresh database — with only the authenticated revoke, a direct SELECT as
-- gptdoc_api still succeeded. gptdoc_admin owns the tables and keeps
-- everything without any grant.

REVOKE SELECT, INSERT, UPDATE, DELETE
  ON public.refresh_tokens, public.one_time_tokens, public.login_attempts
  FROM authenticated, service_role;
