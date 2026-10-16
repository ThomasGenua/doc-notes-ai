-- Standalone restricted API connections call the already-granted membership
-- helpers from the clinic inbox/coverage queries. The Supabase-era migration
-- granted schema lookup only to postgres/service_role; a fresh restricted
-- installation therefore failed with "permission denied for schema private".
-- USAGE permits namespace lookup, not table access, function execution beyond
-- existing grants, CREATE, RLS bypass or membership changes.
GRANT USAGE ON SCHEMA private TO authenticated;
