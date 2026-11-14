-- auth.uid(), auth.role() and auth.email() treat an empty claims GUC as "no actor".
--
-- Ported from origin/main 0056_auth_claims_tolerate_empty_guc.sql (#233).
--
-- request.jwt.claims is a custom GUC. Once a session has set it with
-- set_config(..., true) — withActor() and every other transaction-bound actor —
-- the placeholder outlives the transaction as '' rather than reverting to
-- unset. The 0001 definitions cast that value to jsonb before NULLIF, so ''
-- raised 22P02 on the next checkout of the pooled connection that did not bind
-- claims itself. That broke account deletion and the scheduled AI routes.
--
-- Applying NULLIF before the cast removes the class at the source: '' and an
-- unset GUC both mean no actor, so auth.uid() is NULL and every RLS policy
-- comparing against it denies. Anything else that is not valid JSON still
-- raises, so a malformed claim fails closed instead of being read as anonymous.
--
-- Same signatures, language, volatility and owner; CREATE OR REPLACE keeps the
-- existing EXECUTE grants. The call-site binds (account deletion,
-- connectWithoutActor) stay as defence in depth.

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $fn$
  SELECT NULLIF(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid
$fn$;

CREATE OR REPLACE FUNCTION auth.role() RETURNS text
LANGUAGE sql STABLE AS $fn$
  SELECT NULLIF(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '')
$fn$;

CREATE OR REPLACE FUNCTION auth.email() RETURNS text
LANGUAGE sql STABLE AS $fn$
  SELECT NULLIF(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email', '')
$fn$;
