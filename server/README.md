# gptdoc-api

Phase 2 of the migration off Supabase. See
`docs/migration-to-standalone-postgres.md` for the full plan.

Node 22 + Fastify + Postgres. No Supabase dependency.

## Do this first

Before building anything on top of this, confirm the assumption the entire
cutover rests on: that GoTrue's bcrypt hashes verify unchanged.

```bash
# In the Supabase SQL editor, for a THROWAWAY account whose password you know:
#   SELECT encrypted_password FROM auth.users WHERE email = 'test@example.com';

npm install
GOTRUE_TEST_HASH='$2a$10$...' GOTRUE_TEST_PASSWORD='...' npm test
```

If that test fails, cutover means a forced password reset for every clinician,
which is a different project with a different comms plan. The test skips
silently when the env vars are absent, so a green run without them proves
nothing.

## Running

```bash
cp .env.example .env      # then fill in DATABASE_URL and JWT_SIGNING_KEY
npm install
npm run dev
```

Apply migrations in order — `supabase/migrations/20260729120000_*` (which
creates `public.users`) must run before `server/migrations/0002_*`.

## Layout

```
src/
  config.ts           env validation; throws on boot rather than at first use
  db.ts               pool, withActor() / withoutActor()
  app.ts              Fastify wiring, auth hook, error handler
  auth/
    password.ts       bcrypt, GoTrue-compatible
    tokens.ts         access JWTs, opaque rotating refresh tokens
    service.ts        login / refresh / logout
    routes.ts         HTTP surface
  authz/
    scopes.ts         authorization predicates that compile to SQL
    policies.ts       per-table registry, ported from the RLS policies
migrations/
  0002_auth_server_tables.sql
```

## Two things to understand before changing anything

**Authorization compiles into the query.** `authz/scopes.ts` produces WHERE
fragments; it never filters after fetching. Fetch-then-filter is how
application-layer authorization usually leaks — counts computed pre-filter,
pagination over invisible rows, aggregates built from unfiltered data, and
eventually someone returns the array before the filter runs. Keep new scopes in
that shape.

`authz/policies.ts` is the app-layer equivalent of 351 RLS policies. Anything
absent from it is denied, so adding a table to the API without adding it there
fails closed. Review changes to that file like you would a database migration.

**RLS may still be underneath.** With `ENFORCE_DATABASE_RLS=true` the API
connects as a non-BYPASSRLS role and publishes `request.jwt.claims` per
transaction, so the database enforces the same rules a second time. It costs one
statement per transaction. The security review preceding this migration found a
cross-tenant SDOH read, a shared-email ambiguity across six policies, and an
`intake_responses` policy open to every authenticated user — in each case the
database was the only place the rule existed. Leaving it on is recommended.

## Security decisions worth not undoing

- **Refresh tokens are httpOnly cookies**, not localStorage. Supabase-js used
  localStorage; any XSS in the frontend would hand over a long-lived credential
  to a clinical record system.
- **Refresh tokens rotate, and reuse revokes the family.** A replayed token
  cannot be attributed to attacker or client, so both are signed out.
- **Login failures are indistinguishable.** Unknown email and wrong password
  return the same error and spend the same time, so the endpoint cannot be used
  to enumerate which clinicians have accounts.
- **Request bodies are never logged.** They contain PHI.
- **Only digests are stored** for refresh and one-time tokens.

## Not built yet

Registration, email verification, password reset, magic link, and Google OAuth
(GoTrue handled all of these). Data endpoints. The client adapter that replaces
`src/integrations/supabase/client.ts`. The 23 edge functions. Storage on S3.
