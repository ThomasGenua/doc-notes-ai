-- The API roles could empty audit trails and note history with TRUNCATE.
--
-- Ported from main's server/migrations/0013_revoke_truncate_from_api_roles.sql.
--
-- ROW SECURITY DOES NOT APPLY TO TRUNCATE: there is no per-row check to fail,
-- so the privilege by itself is the whole authorisation. 0005's sweep grants
-- only SELECT/INSERT/UPDATE/DELETE, but many database/migrations files carry
-- `GRANT ALL ON public.x TO service_role`, and ALL includes TRUNCATE. The API
-- login role assumes `authenticated` for user transactions (SET LOCAL ROLE)
-- and may also be a member of service_role, so a statement on the API
-- connection could run, for example:
--
--     TRUNCATE public.audit_logs;
--     TRUNCATE public.note_revisions;
--     TRUNCATE public.patient_ai_consent_events;
--
-- Nothing in this application truncates anything. Bulk deletes run on the
-- admin connection, whose role owns these tables and keeps every privilege
-- without a grant. So this removes a capability that was never used.
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM anon, authenticated, service_role;

-- The same for tables created later by the role running migrations. The
-- default privileges in 0001 already grant only SELECT/INSERT/UPDATE/DELETE,
-- so this is belt and braces; a table acquires TRUNCATE through an explicit
-- GRANT ALL, which check-schema now reports.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE TRUNCATE ON TABLES FROM anon, authenticated, service_role;
