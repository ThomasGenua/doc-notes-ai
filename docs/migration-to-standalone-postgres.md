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

### Phase 2 — Stand up the API server

Node + Fastify + a Postgres pool against a **replica** of production. Implement:

- **Identity**: register, login, refresh, logout, password reset, email
  verification, magic link. GoTrue stores bcrypt in `encrypted_password`, so
  existing passwords verify unchanged — confirm this against a real hash early,
  it is the difference between a silent cutover and mass password resets.
- **Tokens**: short-lived access JWT (`sub` claim, ~15 min) plus rotating
  refresh tokens in a `refresh_tokens` table with revocation. Reuse detection
  matters here — a stolen refresh token on a PHI system should invalidate the
  family, not just fail.
- **Authorization**: a guard layer, not scattered checks. Every one of the 351
  policies becomes a named, testable predicate. Port them mechanically from the
  migrations rather than re-deriving intent — several encode non-obvious rules
  (portal identity via `patient_portal_accounts`, lab release gating,
  break-glass) that this codebase learned the hard way.
- **Data endpoints**: cover the tables the 228 calls touch.

### Phase 3 — Client adapter

Replace `src/integrations/supabase/client.ts` with an adapter exposing the same
shape (`.from().select().eq()`, `.auth.*`, `.functions.invoke`). The 82 files
compile unchanged. Migrate them to a real typed API client incrementally, at
whatever pace suits.

### Phase 4 — Edge functions and storage

23 Deno functions become API routes. They already verify JWTs and use a
service-role client, both of which map cleanly onto the new server. Storage: one
bucket, `patient-documents`, currently private and foldered by physician id —
move to S3 with pre-signed URLs and keep the same folder convention so paths in
`patient_documents` stay valid.

Realtime has no direct replacement. Four call sites: either `LISTEN`/`NOTIFY`
plus a WebSocket, or polling, or drop.

### Phase 5 — Cutover

1. Rehearse end-to-end on a production-shaped copy. Not optional for PHI.
2. Install the `auth.uid()` shim from phase 1's closing comment.
3. Freeze writes, final `pg_dump`/restore, verify row counts and the audit hash
   chain, repoint DNS.
4. Drop the `sync_auth_users` trigger; `public.users` becomes authoritative.
5. Keep Supabase intact and readable for a defined rollback window.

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
| Password hashes don't verify | Test against a real GoTrue hash in phase 2, before anything else |
| A policy is mistranslated into app code | Port mechanically from SQL; test each against the RLS behaviour it replaces |
| Refresh token theft | Rotation with reuse detection, family invalidation |
| Audit chain breaks in transit | Verify `AuditIntegrityBadge` passes post-restore; chain is per-physician |
| OAuth regression | Google sign-in is GoTrue today; needs its own implementation and test |
| Email deliverability | Verification, reset and magic-link mail moves to Resend/SES with new templates and a warmed domain |
| Data residency | Whatever hosts the new Postgres must stay in Canada — the privacy policy commits to `ca-central-1` |

## Things that port unchanged

The `private.*` helpers, the audit hash-chain triggers, `pgcrypto` usage, and
every table definition are standard Postgres. `storage.foldername()` (9
references) and the `service_role`/`supabase_admin` role names hardcoded in
`audit_logs_block_mutations()` are the only Supabase-specific SQL in the schema.
