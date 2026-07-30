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
  HTTP requests**: registration → email confirmation (via SQL, standing in
  for clicking an emailed link) → login → an authenticated `/data/patients`
  insert and read → a second physician's login proving cross-tenant isolation
  holds through the actual API, not just at the database → 2FA
  setup/verify-setup/status with real generated TOTP codes → account deletion
  cascading correctly → cron routes 403ing on a missing/wrong
  `X-Cron-Secret` and 503ing without `AI_GATEWAY_API_KEY` → unexposed and
  nonexistent tables both returning an identical 403 (no existence oracle).
  Three genuine, load-bearing bugs surfaced this way and are now fixed — see
  `server/README.md`'s "known limits" section for the detail on each:
  RLS-enabled-with-no-policy session tables, a shared non-`BYPASSRLS`
  connection pool for actor-less operations, and a missing `public.profiles`
  row for every server-created user (the trigger that used to create it lived
  on `auth.users`, which this server never writes to).

**Still not exercisable in this environment**, and not to be assumed working
until they are: real Google OAuth credentials, a warmed outbound-mail sending
domain, and a second server process — so refresh-token reuse-detection across
instances and realtime NOTIFY fan-out under concurrency remain unverified.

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
| Password hashes don't verify | Test against a real GoTrue hash before anything else — `server/README.md`'s "Do this first". Still not done against a *real* GoTrue hash (only the gating test's structure was verified, via its correct skip behavior without one) — a real hash from the production `auth.users` table is the one input this environment cannot fabricate |
| A policy is mistranslated into app code | Ported mechanically from SQL in `authz/policies.ts`; `authz/policies.test.ts` asserts deny-by-default, no interpolation, and the lab-release/portal-identity rules specifically. **Now also verified against real RLS behavior** — see "Verified live": cross-tenant isolation confirmed live both directly against Postgres and through the booted API server |
| Refresh token theft | Rotation with reuse detection, family invalidation — implemented in `auth/service.ts`; reuse-across-server-instances not yet exercised (needs a second process, not available in this environment) |
| Audit chain breaks in transit | Verify `AuditIntegrityBadge` passes post-restore; chain is per-physician. Trigger firing and chain correctness now confirmed live on a real INSERT — see "Verified live" |
| OAuth regression | Reimplemented directly against Google (`auth/oauth.ts`) rather than through GoTrue or Lovable's SDK — still untested without real Google credentials |
| Email deliverability | Verification, reset and magic-link mail now goes through Resend (`email/mailer.ts`) with plaintext templates — still needs a warmed sending domain and SPF/DKIM/DMARC before cutover, or resets land in spam |
| Data residency | Whatever hosts the new Postgres must stay in Canada — the privacy policy commits to `ca-central-1` |
| A shared transaction silently swallows partial batch work | A single failed statement aborts the rest of a Postgres transaction, and committing an aborted one rolls back instead of raising — found and fixed in `account/delete.ts` (SAVEPOINTs per table) and `clinical/triage-message.ts` (one transaction per message instead of one for the whole batch) during review. Any new loop that shares a `withActor()` transaction across independent, continue-on-failure items needs the same scrutiny |
| Actor-less operations share the wrong connection role | `withoutActor()`, `account/delete.ts`, and `cron/routes.ts` used the same non-`BYPASSRLS` pool as per-user requests, so registration and cron/account-deletion were broken outright under `ENFORCE_DATABASE_RLS=true` — found by booting the real server, not by review. Fixed with a separate `adminPool`/`DATABASE_ADMIN_URL` — see the note above the "Risk register" heading |
| A trigger on `auth.users` has no server-side equivalent | `handle_new_user()` (creates `public.profiles` on signup) fires on `auth.users`, which this server never inserts into — every server-created user had no profile row, silently breaking 2FA. Fixed by inserting the profile row directly in `register()` and `upsertOAuthUser()`. Worth grepping the full migration history for any other `AFTER INSERT ON auth.users`/`AFTER INSERT ON auth.identities` trigger before cutover — this was the only one found, but it was found by exercising 2FA end to end, not by that grep |

## Things that port unchanged

The `private.*` helpers, the audit hash-chain triggers, `pgcrypto` usage, and
every table definition are standard Postgres. `storage.foldername()` (9
references) and the `service_role`/`supabase_admin` role names hardcoded in
`audit_logs_block_mutations()` are the only Supabase-specific SQL in the schema.
