# Migrating off Supabase to standalone Postgres

Target architecture: a Node API server in front of a Postgres database you run,
with authorization in application code, your own identity and token issuance,
and object storage on S3-compatible infrastructure. No Supabase components.

## Coupling surface (measured, not estimated)

| Surface | Count | Notes |
|---|---|---|
| `auth.uid()` in RLS | 362 across 351 policies | Portable — see "Two levers" |
| FKs → `auth.users(id)` | 18 | Handled in phase 1 |
| `supabase.from()` calls | 228 across 82 files | Behind one import |
| `supabase.auth.*` calls | 15 (10 distinct methods) | Small surface, high risk |
| `functions.invoke` | 36 | 23 edge functions |
| `supabase.storage` | 5 | One bucket |
| Realtime channels | 4 | No PostgREST equivalent |

## Two levers that make this tractable

**1. One client chokepoint.** All 228 data calls and 15 auth calls import from
`src/integrations/supabase/client.ts`. Replacing that module's export with a
compatible adapter migrates all 82 files at once, and lets call sites move to
idiomatic API calls gradually instead of in a single change.

**2. `auth.uid()` is five lines of SQL.** It reads a session GUC that PostgREST
sets from the verified JWT. Define it yourself and all 351 policies keep working
on any Postgres. This is what makes RLS-as-backstop nearly free even though this
plan puts authorization in application code.

**Only four user fields are consumed** — `id` (320×), `email` (5×),
`user_metadata` (2×), `created_at` (1×). The auth adapter's contract is small.

## Phases

Each phase ships independently and is reversible on its own.

### Phase 1 — Decouple the schema (done)

`20260729120000_decouple_from_supabase_auth.sql`. Runs on Supabase with the app
live. Creates `public.users`, backfills from `auth.users`, keeps them in sync via
trigger, and repoints all 18 FKs. Nothing else changes: GoTrue still issues
tokens, `auth.uid()` still resolves, no application code is touched.

After this the `public` schema stands alone and can be dumped and restored onto
any Postgres.

### Phase 2 — Stand up the API server (done)

Node + Fastify + a Postgres pool. See `server/README.md` for the full layout;
summary of what landed:

- **Identity**: register, login, refresh, logout, password reset, email
  verification, magic link, Google OAuth (`server/src/auth/`). GoTrue's bcrypt
  hashes verify unchanged (`password.ts`) — **confirm this against a real hash
  before trusting any of it**, per `server/README.md`'s "Do this first". Google
  OAuth is reimplemented directly against Google rather than through Lovable's
  cloud-auth SDK, which goes away along with Supabase.
- **Tokens**: short-lived access JWTs plus rotating, digest-only refresh tokens
  in `refresh_tokens`, with reuse detection that revokes the whole family.
  Delivered as an httpOnly cookie, not localStorage.
- **Authorization**: `authz/scopes.ts` + `authz/policies.ts` — the 351 RLS
  policies ported to predicates that compile into the query's WHERE clause,
  never filter-after-fetch. Unlisted tables/actions deny by default.
- **Data endpoints**: `GET/POST/PATCH/DELETE /data/:table`, covering the 228
  call sites' operator surface (measured: eq/neq/gt/gte/lt/lte/like/ilike/is/
  in/not/or/match/order/limit/range/single/maybeSingle, plus declared resource
  embeds and real `ON CONFLICT` upsert).
- **AI proxy**: `ai/registry.ts` — 21 of 23 edge functions as prompt/model
  configuration (including vision input and tool-call output), the remaining 2
  as dedicated routes under `clinical/` because they read the database
  themselves. Every route authenticates and logs the disclosure before sending,
  refusing to send if the log can't be written — both properties the original
  functions were hardened to have, carried forward rather than lost in the
  rewrite.
- **2FA, account deletion, reminders, risk calculator, eligibility mock, cron
  jobs**: the remaining edge functions, each ported with the security
  properties the earlier hardening pass added intact (see `server/README.md`'s
  "What each remaining edge function became").
- **Realtime**: `realtime/` — WebSocket + Postgres `LISTEN`/`NOTIFY` for the 3
  tables actually subscribed to (`clinical_alerts`, `tasks`, `appointments`),
  plus in-memory presence for the note-viewing indicator. Allowlisted, not
  general — see `server/src/realtime/routes.ts`.
- **Storage**: S3 pre-signed URLs, same physician-id folder convention as the
  Supabase bucket.

**Known limits, stated rather than hidden:** realtime presence is
single-process (no cross-instance fan-out); 2FA backup codes remain plaintext
(hashing them would invalidate every already-issued code — a deliberate,
separate decision, not an oversight); `verify-eligibility` was always a mock
and still is; 2FA itself is a client-side gate rather than a server-enforced
second factor, matching the original app rather than a regression introduced
here. Full list in `server/README.md`.

**A second connection pool (`adminPool`) backs the actor-less paths.**
`withoutActor()` (login, registration, password reset, OAuth) and the
account-deletion/cron routes need to write and read across rows that no
`auth.uid()`-scoped RLS policy can admit, because there is no actor yet for
one to match — `public.users` has no INSERT policy at all, for instance, so a
fresh registration has nothing else it could legitimately run as. Under
`ENFORCE_DATABASE_RLS=true`, `db.ts` connects these through a second pool
backed by `DATABASE_ADMIN_URL` (a genuinely `BYPASSRLS` role), separate from
the per-request `pool` that `withActor()` uses. This was not part of the
original design — it was added after live testing against a real
RLS-enforcing database showed registration and login failing outright without
it (see "Verified live" below).

### Phase 3 — Client adapter (done)

`src/lib/api/client.ts` reproduces the measured supabase-js surface — 228
`.from()`, 15 `.auth.*`, 36 `functions.invoke` (routed to either the AI proxy or
a dedicated route via `FUNCTION_ROUTES`), 5 storage calls, 4 `.upsert()` (real
`ON CONFLICT`, not degraded to insert), 4 realtime channels. Wired behind
`VITE_USE_API_SERVER`, defaulting off, in
`src/integrations/supabase/client.ts`.

**Read that file's top comment before trusting "the frontend type-checks
clean" as more than it is.** The adapter is exported cast to
`typeof supabaseClient`, which is what lets all 82 files compile unmodified —
but it also means every call site type-checks against supabase-js's real
type, never against the adapter's own type. `tsc` passing proves the code is
valid TypeScript against the shape Supabase exposed; it does **not** prove the
adapter actually implements that shape at runtime. One real bug was caught
this way during review, by reading rather than by the compiler: `.subscribe()`
must return the channel synchronously (callers assign it directly and pass
that reference to `removeChannel()` later) — an `async subscribe()` returning
a `Promise` would have compiled without error and broken three components at
runtime.

### Phase 4 — Cutover

1. Rehearse end-to-end on a production-shaped copy. Not optional for PHI.
2. Install the `auth.uid()` shim from phase 1's closing comment.
3. Freeze writes, final `pg_dump`/restore, verify row counts and the audit hash
   chain, repoint DNS.
4. Drop the `sync_auth_users` trigger; `public.users` becomes authoritative.
5. Keep Supabase intact and readable for a defined rollback window.

## Verified live

Everything above was reasoned through and reviewed, but reasoning and review
have a real ceiling — three of the bugs below were found only by actually
running the code, and none of them were caught by `tsc` or by reading the
code closely. This section exists so "the plan is sound" isn't confused with
"the plan was executed."

Done, against a real local Postgres 16 (not Supabase-hosted) with 55 of the
57 real historical migrations applied on top of a minimal `auth`/`storage`/
roles scaffold standing in for the parts of the Supabase platform the
migrations assume exist, plus all of this project's own authored migrations —
86 tables, 311 live RLS policies in total:

- **`npm install` (real, unproxied registry — not `bun install`, which 403s
  against this environment's mirror), `npm run typecheck` (clean), `npm test`**
  (9 pass, 3 skip — the skips are the gating password test correctly refusing
  to run without a real GoTrue hash to compare against, not a failure).
- **Cross-tenant RLS isolation, live**: physician A's patient is invisible to
  physician B when queried through a non-superuser role with
  `set_config('request.jwt.claims', ...)` set per-transaction, exactly as
  `withActor()` does it.
- **The audit trigger fires automatically** and produces a correctly
  hash-chained row on a real INSERT — not just reviewed as SQL.
- **The SDOH cross-tenant leak fix is live**: no `USING (true)` policy remains
  on any of the three affected tables.
- **A real forward-compatibility bug**, found by simulating the
  post-cutover data state rather than by reading the function: inserting a
  user into `public.users` with no corresponding `auth.users` row (as happens
  for every user created after cutover, once the sync trigger is dropped)
  made `private.current_portal_patient_id()` return NULL, because it read
  `auth.users` for the caller's email instead of `public.users`. Fixed by
  `supabase/migrations/20260730080000_portal-identity-reads-public-users.sql`;
  re-verified live afterward — identity resolves, lab-release gating still
  hides an unreleased result and shows a released one.
- **The real Fastify server, booted against that database and hit with real
  HTTP requests**: registration → email confirmation → login → an
  authenticated `/data/patients` insert and read → a second physician's login
  proving cross-tenant isolation holds through the actual API, not just at
  the database → 2FA setup/verify-setup/status with real generated TOTP
  codes → account deletion cascading correctly → cron routes 403ing on a
  missing/wrong `X-Cron-Secret` and 503ing without `AI_GATEWAY_API_KEY` →
  unexposed and nonexistent tables both returning an identical 403 (no
  existence oracle).
- **The actual frontend, in a real Chromium session (Playwright), against
  the booted server** — not curl, not `tsc`. `VITE_USE_API_SERVER=true`,
  signup → clicking the real emailed verify link → login → the live EHR
  dashboard rendering. This is what found the single largest gap of the
  whole migration: **62 of the 79 tables the frontend actually queries via
  `.from()` were missing from `authz/policies.ts`**, so nearly the entire
  app 403'd under the standalone server despite the data layer being
  described as complete. Every one of the 62 is now ported from the live
  `pg_policies` state (not re-derived from migration diffs) and a coverage
  test (`policies.test.ts`) now scans `src/` for every `.from()` call and
  fails if one isn't registered, so this can't silently recur.
- **The emailed verify/reset/magic-link links were never actually consumed
  by the frontend at all** — GoTrue used to resolve these itself and
  redirect back with a session already established; the standalone server
  has no such redirect step, and nothing had been wired up to read the
  `token` query param and call the corresponding endpoint. Found the same
  way — clicking the real link in a real browser — and fixed in `Auth.tsx`.
- **Repeated query keys 400'd** — `?date=gte.X&date=lt.Y`, PostgREST's own
  shape for a range filter and used throughout the app's date-range queries.
  Fastify parses a repeated key as an array; `filterClauses`/`parseFilter`
  only handled a single string, so every such request failed outright with
  a 400 the moment a real date-range query came from the real UI. Fixed to
  AND every repetition on the same column instead of only handling a single
  value.
- **Refresh-token reuse detection and failed-login audit logging were both
  silently inert** — the single most serious finding. `login()` and
  `refresh()` each ran a side effect (`recordAttempt()`; the family-wide
  revocation on detected reuse) and then *threw inside the same
  `withoutActor()` transaction* to report the failure — but `withoutActor()`
  rolls back the whole transaction on any thrown error, undoing the side
  effect the instant it ran. A failed login left no row in `login_attempts`
  at all; replaying an already-used refresh token correctly failed, but the
  legitimate, still-current token in the same family kept working
  afterward — the documented "reuse revokes the family" property was dead
  code. Found by running two server processes against one database and
  checking what the database actually recorded after a replay, not by
  reading the code, which reads as correct in isolation. Fixed by having the
  transaction return a result instead of throwing, so it always commits; the
  throw now happens after, outside the transaction.
- **Two real server processes against one database**: refresh-token reuse
  detected on instance A now correctly revokes a token subsequently presented
  to instance B (proving the fix is real, not an artifact of one process's
  in-memory state), and a realtime NOTIFY triggered by a write on instance B
  is correctly relayed to a WebSocket client connected to instance A — proving
  Postgres LISTEN/NOTIFY fan-out is genuinely database-wide, not per-process.
- **A realtime WebSocket, for real**: connect, subscribe, `INSERT` a row
  through the real REST API, receive the `postgres_changes` push over the
  actual socket — the full round trip, not just the trigger or just the
  listener in isolation.
- **The Phase 4 cutover mechanics themselves, rehearsed**: `pg_dump`/restore
  into a fresh database (row counts and the audit hash chain — verified by
  walking the actual hash pointers, not by sorting on `created_at`, which
  ties under concurrent writes — both intact), then the `sync_auth_users`
  trigger actually dropped. Confirmed afterward: an existing (pre-cutover)
  user still logs in; a brand-new user registered *after* the trigger drop
  has zero corresponding `auth.users` row and still resolves correctly
  through the portal-identity path end to end, including through the real
  `/data/:table` API.
- **The AI proxy against a mocked gateway**: real HTTP round trip through
  `/ai/:function` for a plain-content route, a JSON-mode route, and the
  streaming-passthrough route, plus the disclosure-audit row confirmed in
  `audit_logs` for each, plus the 429/402 upstream-error passthroughs. Not
  the real Gemini/Lovable gateway (no credentials here), but the server's own
  request/response handling is now exercised, not just read.
- **S3 presigned URL generation** — this needed no real AWS account: SigV4
  presigning is a local computation, not a network call, so it was exercised
  with fake credentials. Confirmed: a correctly-structured, correctly-scoped
  presigned URL for an owned key; 403 on an unowned patient, an unowned key,
  and a path-traversal attempt.
- **A cross-implementation bcrypt check**: generated a real `$2a$10$` hash
  with Python's `bcrypt` (an independent C binding, not `bcryptjs`) and
  confirmed the server's `verifyPassword()` accepts it. Real evidence of
  spec-level cross-implementation compatibility — not the same as testing an
  actual GoTrue-produced hash (see "still not exercisable" below), but a
  meaningfully stronger signal than "the code looks right."

**Still not exercisable in this environment**, and not to be assumed working
until they are: an actual GoTrue-produced bcrypt hash (needs real production
database access, not just an independent implementation at the same cost/
prefix), real Google OAuth credentials (only the code path, not an actual
consent-screen round trip, has been exercised), a warmed outbound-mail
sending domain, and a real AI provider credential.

## Open decision: keep RLS underneath?

Application-layer authorization is the plan. Whether RLS stays enforced beneath
it is independent and still open:

- **Connect as a `BYPASSRLS` role, skip the GUC** → pure app-layer authz.
- **Connect as a normal role, `SET LOCAL request.jwt.claims` per transaction** →
  app-layer authz with the database as a backstop.

The second costs one statement per transaction and keeps the invariant that a
missed check in application code cannot leak another practice's records. The
security review that preceded this migration found a cross-tenant SDOH read, a
shared-email ambiguity across six policies, and an `intake_responses` policy open
to any authenticated user — in each case the database was the only place the rule
existed, and the only place it needed fixing. Recommend keeping it on.

## Risk register

| Risk | Mitigation |
|---|---|
| Password hashes don't verify | Test against a real GoTrue hash before anything else — `server/README.md`'s "Do this first". A hash from an independent bcrypt implementation (Python's `bcrypt`, not `bcryptjs`) at the same `$2a$10$` cost/prefix now verifies correctly — real cross-implementation evidence, but still not the same as a hash GoTrue itself produced. A real hash from the production `auth.users` table is the one input this environment cannot fabricate |
| The data API only covers a fraction of the tables the app queries | `authz/policies.ts` described itself as covering "the 351 RLS policies" but only had entries for 23 of the 79 tables `.from()` is actually called on — every other table 403'd. Found by clicking through the real frontend in a real browser, not by review (a curl-level test against `patients`, one of the 23, would never have surfaced it). All 62 missing tables now ported from the live `pg_policies` state; a coverage test scans `src/` for every `.from()` call and fails if one is unregistered, so this can't silently recur |
| A policy is mistranslated into app code | Ported mechanically from SQL in `authz/policies.ts`; `authz/policies.test.ts` asserts deny-by-default, no interpolation, and the lab-release/portal-identity rules specifically. **Now also verified against real RLS behavior** — see "Verified live": cross-tenant isolation confirmed live both directly against Postgres and through the booted API server |
| Refresh token theft | Rotation with reuse detection, family invalidation — implemented in `auth/service.ts`. Was silently inert: the revocation ran inside a transaction that then threw to report the rejection, and `withoutActor()` rolls back the whole transaction on any thrown error, undoing the revocation the instant it happened. Found and fixed by running two real server processes and replaying a stale token across them — see "Verified live" |
| Audit chain breaks in transit | Verify `AuditIntegrityBadge` passes post-restore; chain is per-physician. Trigger firing and chain correctness now confirmed live on a real INSERT — see "Verified live" |
| OAuth regression | Reimplemented directly against Google (`auth/oauth.ts`) rather than through GoTrue or Lovable's SDK — still untested without real Google credentials |
| Email deliverability | Verification, reset and magic-link mail now goes through Resend (`email/mailer.ts`) with plaintext templates — still needs a warmed sending domain and SPF/DKIM/DMARC before cutover, or resets land in spam |
| Data residency | Whatever hosts the new Postgres must stay in Canada — the privacy policy commits to `ca-central-1` |
| A shared transaction silently swallows partial batch work | A single failed statement aborts the rest of a Postgres transaction, and committing an aborted one rolls back instead of raising — found and fixed in `account/delete.ts` (SAVEPOINTs per table) and `clinical/triage-message.ts` (one transaction per message instead of one for the whole batch) during review. Any new loop that shares a `withActor()` transaction across independent, continue-on-failure items needs the same scrutiny |
| **A rollback destroys the audit row that was supposed to outlive it** | The single most recurrent defect in this project — three instances, each silently disabling a named control while reading as correct: failed-login recording, refresh-token reuse revocation, and PHI-disclosure logging in `pre-chart-brief.ts`/`triage-message.ts`. The last is the worst: the outbound `fetch()` sat inside the transaction that wrote the disclosure, so a reset or timeout rolled the record back for chart data that had already reached the provider — proven against a gateway that swallows the body then kills the socket (945 bytes sent, 0 audit rows). All three are fixed and `server/README.md` now opens with the rule. Treat any `withActor`/`withoutActor` callback containing both a deliberate write and a later throw as suspect |
| Fastify error handling leaks driver internals | `app.setErrorHandler()` in `app.ts` was registered *after* the route plugins, so every route kept Fastify's default handler and the sanitising block was dead code — a failed insert returned `duplicate key value violates unique constraint "profiles_user_id_key"` to the client, exposing table/column/constraint names off a PHI system. Fixed by moving the call above the registrations. Note the ordering is load-bearing and invisible in review: registering it later parses, type-checks, and silently does nothing |
| Actor-less operations share the wrong connection role | `withoutActor()`, `account/delete.ts`, and `cron/routes.ts` used the same non-`BYPASSRLS` pool as per-user requests, so registration and cron/account-deletion were broken outright under `ENFORCE_DATABASE_RLS=true` — found by booting the real server, not by review. Fixed with a separate `adminPool`/`DATABASE_ADMIN_URL` — see the note above the "Risk register" heading |
| A trigger on `auth.users` has no server-side equivalent | `handle_new_user()` (creates `public.profiles` on signup) fires on `auth.users`, which this server never inserts into — every server-created user had no profile row, silently breaking 2FA. Fixed by inserting the profile row directly in `register()` and `upsertOAuthUser()`. Worth grepping the full migration history for any other `AFTER INSERT ON auth.users`/`AFTER INSERT ON auth.identities` trigger before cutover — this was the only one found, but it was found by exercising 2FA end to end, not by that grep |

## Things that port unchanged

The `private.*` helpers, the audit hash-chain triggers, `pgcrypto` usage, and
every table definition are standard Postgres. `storage.foldername()` (9
references) and the `service_role`/`supabase_admin` role names hardcoded in
`audit_logs_block_mutations()` are the only Supabase-specific SQL in the schema.
