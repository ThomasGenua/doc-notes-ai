# gptdoc-api

The application's backend. Node 22 + Express + Postgres, with no Supabase
dependency of any kind — see `docs/migration-to-standalone-postgres.md` for how
it got here.

The frontend talks to this exclusively; `VITE_USE_API_SERVER=true` is set and
there is no longer another branch to fall back to.

The bcrypt compatibility test in `src/auth/password.test.ts` predates the
cutover: it existed to prove GoTrue's hashes would verify unchanged, so that
migrating did not mean a forced password reset for every clinician. There is no
Supabase project to take a hash from now, but the test is kept — this server
still writes and verifies bcrypt, and the test pins that behaviour against a
known-good hash from any source.

## Running

```bash
cp .env.example .env      # then fill in DATABASE_URL and JWT_SIGNING_KEY
npm install
npm run dev
```

If `ENFORCE_DATABASE_RLS=true` (the recommended default) and `DATABASE_URL`'s
role is not itself `BYPASSRLS`, also set `DATABASE_ADMIN_URL` to a connection
string for a role that is. Login, registration, password reset, OAuth, account
deletion, and the cron routes all run with no per-user actor to scope RLS by
and need that elevated connection — see `db.ts`'s `withoutActor()` and
`adminPool`. Skipping this is not a soft degradation: registration fails
outright with "new row violates row-level security policy for table users",
confirmed by actually booting the server against a real RLS-enforcing
database.

## Health and readiness

`GET /health` is liveness: the process is up. It touches nothing external, so a
restart policy keyed on it does not cycle the process over a dependency
restarting cannot fix.

`GET /ready` is readiness: this instance can serve a request that needs data. It
runs `SELECT 1` and answers 503 when it cannot.

**Point the load balancer at `/ready` and the restart policy at `/health`.**
They differ exactly when it matters. Stopping Postgres under a running server
was verified to produce `/health 200, /ready 503` with the process staying
alive, and both back to 200 once the database returned — no restart, and the
LISTEN connection reconnected on its own. Keying a load balancer on `/health`
would have kept routing traffic to an instance that could not read a chart.

## Tests that need a database

`npm test` runs without one and skips what cannot run. Two suites give real
coverage only when a database is present, and both are worth running before a
release:

```bash
DATABASE_URL=postgres://…  DATABASE_ADMIN_URL=postgres://… \
JWT_SIGNING_KEY=…          TOTP_ENCRYPTION_KEY=… \
npm test
```

- **`src/ai/disclosure.test.ts`** — that chart content does not reach the AI
  subprocessor unless the disclosure was recorded first, and that when the
  audit write fails **nothing is transmitted at all**. It asserts against a
  stub gateway rather than against the audit table alone, because a test that
  only checked for an audit row would pass equally well if the disclosure were
  written *after* transmission — which is the bug it exists to catch.
- **`src/auth/password.test.ts`** — GoTrue bcrypt compatibility, gated
  separately on `GOTRUE_TEST_HASH` / `GOTRUE_TEST_PASSWORD`.

## Pilot release evidence

`npm run check:pilot-release -- --manifest <packet.json>` runs the existing local
software checks and combines candidate-bound artifacts with manual operational,
device/model, EMR and approval evidence. It requires a clean committed candidate,
never calls paid capture or deployment commands, and fails closed on missing
evidence. `--evidence-only` re-evaluates an existing packet without rerunning
software checks.

`npm run --silent pilot:report -- --json --scope <synthetic-cohort.json>` exports
only the selected synthetic cohort/window through a read-only transaction.
Without those flags, the existing human-readable operational report is unchanged.
The scope/classification is supplied by the operator, not inferred from charts.

See [the evidence contract](../docs/pilot-release-report.md) and
[local runner prerequisites](../docs/ops/pre-merge-checks.md). Native Windows
execution of the full POSIX runner is not claimed. The report is not a clinical
or legal certification and does not replace hosted checks.

## Building the schema

```bash
DATABASE_ADMIN_URL=postgres://…  npm run migrate
```

This builds the entire schema on an empty Postgres. There is no Supabase
project to migrate from, so the migrations are the source of truth and the
runner replays them in this order:

1. **`server/migrations/0001_bootstrap_standalone.sql`** — the floor beneath
   everything else. The 64 `supabase/migrations` were written against a Supabase
   database and assume platform objects that a stock Postgres does not have: an
   `auth` schema with `auth.uid()`, a GoTrue-shaped `auth.users`, the `anon` /
   `authenticated` / `service_role` roles, `storage.*`, `realtime.*`, the
   `supabase_realtime` publication, and table privileges granted outside the
   migrations entirely. Without it the first migration fails; without the
   grants, *every* query fails on "permission denied for table" before RLS is
   ever consulted.
2. **`supabase/migrations/*.sql`** in filename order — the application schema
   and all its RLS policies, applied unmodified. They are deliberately not
   rewritten to suit the new host; rewriting history to match the destination is
   how the two quietly diverge.
3. **`server/migrations/0002`–`0005`** — refresh tokens, one-time tokens and
   login attempts (`0002`); the NOTIFY triggers backing realtime (`0003`);
   `0004`, which disables RLS on the three tables in `0002` (they are never
   reached via `/data/:table` and no `auth.uid()`-based policy on them could be
   meaningful — that file's comment explains why enabling it was a bug, found by
   hitting `/auth/register` on a live server); and `0005`, a grants sweep so the
   result does not depend on which role ran which migration.

Each file runs in its own transaction and is recorded in `schema_migrations`, so
re-running is a no-op and a failure leaves nothing half-applied. Editing a
migration that has already been applied is a hard error rather than a silent
skip.

**Two migrations are skipped deliberately** and recorded with
`status = 'skipped'`: the pair that enable `pg_cron`/`pg_net` and schedule the
encounter-audio purge through them. `pg_net` is Supabase's in-database HTTP
client and does not exist elsewhere, and its purpose was to let the database
call an edge function. There are no edge functions here — the server exposes
its own `/cron` routes, gated on `CRON_SECRET`. **Point a scheduler at those or
the encounter-audio retention purge will not run**, which is the same gap that
existed on Supabase and is worth closing this time.

Verify a build with:

```sql
SELECT count(*) FROM pg_policies WHERE schemaname = 'public';  -- expect ~315
SELECT name FROM schema_migrations WHERE status = 'skipped';
```

## Layout

```
src/
  config.ts           env validation; throws on boot rather than at first use
  db.ts               pool + adminPool, withActor() / withoutActor()
  app.ts              Express wiring, error handler, Postgres error mapping
  middleware.ts       authenticate + rate limiters (own module: app.ts imports
                      every route module, so exporting these from there cycles)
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
  citations/
    citations.ts       title matching and grading (ported from the edge function)
    lookup.ts          PubMed / Crossref resolution
    routes.ts          POST /clinical/verify-citations
scripts/
  migrate.ts          builds the schema from bootstrap + supabase/ + server/
  backup.sh           pg_dump, verified readable before it is kept
  restore.sh          restore and verify — see docs/backup-and-restore.md
migrations/
  0001_bootstrap_standalone.sql   auth schema, auth.uid(), roles, grants
  0002_auth_server_tables.sql
  0003_realtime_notify_triggers.sql
  0004_fix_auth_table_rls.sql
  0005_grant_sweep.sql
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

## Three things to understand before changing anything

**A transaction that throws loses everything it wrote.** `withActor()` and
`withoutActor()` roll back on any thrown error, so a side effect written for
its own sake — an audit row, a security revocation — is destroyed by a later
throw in the same callback. Three separate bugs in this codebase came from
exactly that, each one silently disabling a control that reads as correct in
the source: failed logins recorded nothing, refresh-token reuse revoked
nothing, and a PHI disclosure record vanished for data already sent to a
third party. Rules that follow from it:

- Never put a network call inside one of these transactions. Commit, then send.
- To reject a request *after* writing an audit row, return a result and throw
  outside the transaction (`auth/service.ts` shows the shape) — do not throw
  from inside it.
- Throwing to roll back is fine and sometimes intended, but only when
  undoing the write is the actual goal (`data/routes.ts`'s scope violations).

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

  **The discipline has a second half that is easy to get wrong**: the
  disclosure must be *committed* before the outbound call, which means the
  call cannot be inside the transaction that wrote it. `pre-chart-brief.ts`
  and `triage-message.ts` originally had the `fetch()` inside — a thrown
  error from it (reset, timeout, malformed JSON) rolled the transaction back
  and destroyed the disclosure record for a payload that had already reached
  the provider. Demonstrated against a gateway that accepts the full body and
  then destroys the socket: 945 bytes of chart data transmitted, and zero
  audit rows afterwards. Any new call site must commit the disclosure, then
  send — never both in one transaction. It is also why these routes no longer
  hold a pooled connection open across an inference call.
- **2FA is a client-side gate, not a server-side second factor** — matching
  the original app exactly. `login()` issues a full session regardless of
  `profiles.two_factor_enabled`; the frontend (`Auth.tsx`) separately checks
  that flag after signing in and blocks its own UI behind a verify screen
  until `POST /auth/2fa {action: 'verify'}` succeeds. A captured access token
  or a client that skips that check bypasses 2FA entirely — true of the
  Supabase original too, not a regression introduced here. Making 2FA an
  actual server-side gate (refusing to issue a full-scope session until the
  code is verified) would be a real security improvement but is a product
  decision beyond what this migration set out to change.
- **This has now actually been run**, not just written and type-checked:
  dependencies installed, `npm run typecheck` and `npm test` both pass, and
  the full stack was exercised against a real local Postgres 16 instance with
  the real (55-of-57) Supabase migration history applied on top of a minimal
  `auth`/`storage`/roles scaffold. Verified live, over real HTTP against a
  booted server: registration → email confirmation → login → an authenticated
  `/data/patients` insert and read, cross-tenant isolation (a second physician
  sees zero of the first physician's patients), 2FA setup/verify-setup/status
  via real generated TOTP codes, account deletion cascading correctly, cron
  routes rejecting missing/wrong `X-Cron-Secret` and failing closed without
  `AI_GATEWAY_API_KEY`, and unexposed/nonexistent tables both returning an
  identical 403. A second pass then drove the actual frontend, in a real
  Chromium session, against the booted server — not curl — plus two server
  processes against one database, an actual `pg_dump`/restore/drop-the-sync-
  trigger cutover rehearsal, a mocked AI gateway, and fake-credential S3
  presigning. Six real, load-bearing bugs were found this way in total — none
  of them caught by `tsc` or by code review alone:
  1. `login_attempts`/`refresh_tokens`/`one_time_tokens` had RLS enabled with
     no policies at all, assuming a `BYPASSRLS` connecting role that
     `ENFORCE_DATABASE_RLS=true` deliberately doesn't use — fixed by
     `migrations/0004_fix_auth_table_rls.sql`.
  2. `withoutActor()`, `account/delete.ts`, and `cron/routes.ts` all shared the
     same non-`BYPASSRLS` pool as the per-user `withActor()` path, so
     registration (`public.users` has no INSERT policy — nothing else could
     legitimately run as) and cron/account-deletion (silent zero-row no-ops
     under RLS, not an error) were all broken under the recommended config —
     fixed by splitting off `adminPool` in `db.ts`, backed by
     `DATABASE_ADMIN_URL`.
  3. `handle_new_user()` — the trigger that creates each user's `public.profiles`
     row — fires on `INSERT INTO auth.users`, which nothing in this server ever
     does (`registration.ts` and `oauth.ts` both insert into `public.users`
     directly). Every user created through the new server had no profile row
     at all, silently breaking 2FA (`profiles.two_factor_secret` had nowhere to
     be written) and anything else keyed on `profiles`. Fixed by inserting the
     profile row directly in both `register()` and `upsertOAuthUser()`.
  4. **`authz/policies.ts` only registered 23 of the 79 tables the frontend
     actually queries via `.from()`** — every other table (chat, tasks,
     clinical alerts, templates, billing/claims, RPM, practices, and more)
     403'd with "No such resource" the instant a real browser session tried
     to use them. This is the single largest gap found in the whole
     migration and was only visible by actually clicking through the UI — a
     curl test against `patients` (one of the 23 already-registered tables)
     would never surface it. All 62 missing tables are now ported from the
     live `pg_policies` state, and `policies.test.ts` gained a coverage test
     that scans `src/` for every `.from()` call and fails if one isn't
     registered.
  5. Repeated query keys — `?date=gte.X&date=lt.Y`, PostgREST's own shape for
     a range filter and used throughout the app's date-range queries — 400'd
     outright. Fastify parsed a repeated key as an array; `filterClauses`/
     `parseFilter` only handled a single string. Fixed to AND every
     repetition on the same column. (Since the move to Express the parser is
     pinned to `simple` in `app.ts` for exactly this reason — the shape this
     depends on is a configuration choice there, not a framework default.)
  6. **Refresh-token reuse detection and failed-login audit logging were both
     silently inert.** `login()` and `refresh()` each ran a side effect
     (`recordAttempt()`; the family-wide revocation on detected reuse) and
     then threw *inside the same `withoutActor()` transaction* to report the
     failure — but `withoutActor()` rolls back the whole transaction on any
     thrown error, undoing the side effect the instant it ran. A failed
     login left no row in `login_attempts` at all; replaying an
     already-used refresh token correctly failed, but the legitimate,
     still-current token in the same family kept working afterward — the
     documented "reuse revokes the family" property was dead code. This is
     arguably the most serious of the six: it silently defeated a named
     security control. Found by running two server processes against the
     same database and checking what actually got written to the database
     after a replay — reading the code in isolation, it looks correct. Fixed
     by having the transaction return a result instead of throwing, so it
     always commits; the throw now happens after, outside the transaction.

  The emailed verify/reset/magic-link links were also found to be dead —
  GoTrue used to resolve these itself and redirect back with a session
  already established, so nothing in the frontend had ever been wired up to
  read the `token` query param and call the corresponding endpoint. Fixed in
  `src/pages/Auth.tsx`.

  Still not exercisable in this environment: an actual GoTrue-produced
  bcrypt hash (an independent implementation at the same cost/prefix now
  verifies correctly, which is real but different evidence), a real Google
  OAuth consent-screen round trip, a real outbound-mail domain, and a real
  AI provider credential. Treat those as the remaining gap before production
  cutover, not "untested end to end."
