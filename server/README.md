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

Apply migrations in order:

1. `supabase/migrations/20260729120000_*` — creates `public.users` (run first, on Supabase, app still live)
2. `server/migrations/0002_auth_server_tables.sql` — refresh tokens, one-time tokens, login attempts
3. `server/migrations/0003_realtime_notify_triggers.sql` — NOTIFY triggers backing the realtime subsystem

## Layout

```
src/
  config.ts           env validation; throws on boot rather than at first use
  db.ts               pool, withActor() / withoutActor()
  app.ts              Fastify wiring, auth hook, error handler
  auth/
    password.ts       bcrypt, GoTrue-compatible
    totp.ts           RFC 6238 TOTP, ported from the edge function's Web Crypto version
    secretBox.ts       AES-256-GCM encryption for the TOTP secret at rest
    two-factor.ts      setup / verify-setup / verify / disable / status / regenerate-backup
    oauth.ts           Google sign-in (replaces GoTrue's + Lovable's cloud-auth SDK)
    tokens.ts          access JWTs, opaque rotating refresh tokens
    service.ts         login / refresh / logout / session minting
    registration.ts    signup, verification, reset, magic link
    routes.ts           HTTP surface
  authz/
    scopes.ts         authorization predicates that compile to SQL
    policies.ts       per-table registry, ported from the RLS policies
  data/
    filters.ts        PostgREST-shaped filter parsing, identifier safety
    select.ts         projection and declared resource embeds
    routes.ts         GET/POST/PATCH/DELETE /data/:table, real upsert via ON CONFLICT
  ai/
    registry.ts       21 of 23 edge functions as prompt configuration (vision + tool-call support)
    routes.ts         POST /ai/:function, with disclosure audit
  clinical/
    pre-chart-brief.ts   server-side chart read + AI brief, cached
    triage-message.ts    on-demand portal-message classification
    risk-calculator.ts   pure computation, no AI, no disclosure
    eligibility.ts        mock eligibility check (flagged as such — never wired to a real payer)
    reminders.ts          appointment reminders, RLS-bypass fix carried over
  account/delete.ts   full account deletion, ported table-by-table from the edge function
  cron/routes.ts       scheduled briefs/triage, guarded by X-Cron-Secret (not user auth)
  realtime/
    listener.ts        LISTEN app_changes, reconnects on drop
    routes.ts          WebSocket: postgres_changes (3 tables) + presence
  storage/routes.ts   S3 pre-signed URLs
  email/mailer.ts     verification / reset / magic-link mail
migrations/
  0002_auth_server_tables.sql
  0003_realtime_notify_triggers.sql
```

The frontend switches over with `VITE_USE_API_SERVER=true` and
`VITE_API_URL=http://localhost:8080`. Until then
`src/integrations/supabase/client.ts` returns the Supabase client unchanged, so
this server can be developed and tested without disturbing the running app.

`src/lib/api/client.ts`'s `functions.invoke(name, ...)` routes AI prompts to
`/ai/:name` and everything else (two-factor-auth, delete-account,
send-reminder, risk-calculator, verify-eligibility, pre-chart-brief,
triage-message) to its own dedicated route via a small lookup table
(`FUNCTION_ROUTES`) — check there before assuming a function name maps to the
AI proxy.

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

## What each remaining edge function became

Of the 23 originals: 13 are AI-prompt registry entries in `ai/registry.ts`
(including `ocr-chart-import`'s vision block and `analyze-denial`'s two-mode
dynamic prompt), `cron-briefs`/`cron-triage` became `cron/routes.ts`,
`pre-chart-brief`/`triage-message` became dedicated files under `clinical/`
because they read the database themselves rather than taking client-supplied
prompt text, `risk-calculator` and `verify-eligibility` are plain (non-AI)
routes also under `clinical/`, `send-reminder` is `clinical/reminders.ts`,
`delete-account` is `account/delete.ts`, and `two-factor-auth` is
`auth/two-factor.ts`. That's all 23.

## Not built yet / known limits

- **Realtime presence is single-process.** `realtime/routes.ts` keeps presence
  state in memory. It works for one server instance; scaling out horizontally
  needs a shared layer (Redis pub/sub, or extending the Postgres NOTIFY
  mechanism to presence events too) that does not exist yet.
- **Realtime tables are allowlisted, not general.** Only `clinical_alerts`,
  `tasks`, and `appointments` — the three the frontend actually subscribes to.
  Extending it means adding both a NOTIFY trigger
  (`server/migrations/0003_*`) and an entry in `ALLOWED_TABLES`.
- **Backup codes remain plaintext**, matching the original schema, for the
  reason documented in `secretBox.ts` — hashing them (as refresh and one-time
  tokens already are) would invalidate every already-issued code. Worth doing
  as a deliberate follow-up with its own migration path, not silently.
- **`verify-eligibility` was always a mock** and still is; the original's own
  comments say a real integration would call a clearinghouse or a payer's EDI
  270/271 endpoint. Never wired up. Don't let it be mistaken for live once
  this is pointed at production data.
- **The AI-disclosure logging path (`log_phi_disclosure`) is called from many
  places now** (ai/routes.ts, pre-chart-brief.ts, triage-message.ts,
  cron/routes.ts) with the same before-the-request-leaves discipline in each,
  but each is a separate call site — if a future AI feature is added outside
  `ai/registry.ts`, it must reproduce this by hand, since there is no single
  chokepoint enforcing it structurally.
- **Nothing here has been executed.** It was written in an environment with no
  package registry, so it has never been installed, type-checked, or run.
  Before trusting any of it: `npm install`, `npm run typecheck`, the gating
  password test, then exercise each route against a real (non-production)
  database.
