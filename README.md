# GPTDoc

Clinical documentation and practice workflow for doctors and medical office staff in Canada, the United Kingdom, and the United States.
Designed for private practice, clinics, hospitals, and work on the move while
the organization’s existing EMR remains the system of record.

**This is not production software.** `main` still requires operational review.
See [docs/release-candidate.md](docs/release-candidate.md) for the sequence
that has to pass before real patients, and [Before anyone sees a patient with
this](#before-anyone-sees-a-patient-with-this) for the operational list.

**What production runs.** The live site is built from the `gptdoc-v1-launch`
line, not `main`. Changes reach it only as reviewed, hand-ported fixes; `main`
is not merged into it. [CHANGELOG.md](CHANGELOG.md) records every change that
reaches the live build and every change reviewed on `main` and dismissed, with
the reason.

## Individual subscriptions

Doctors pay CAD $79 monthly or CAD $790 annually. Admin staff pay CAD $56 monthly or CAD $560 annually for typed notes, AI conversion, scheduling and check-in. Each account gets one 7-day free trial on its first subscription. Stripe requires a card and automatically charges the selected price when the trial ends unless the subscriber cancels beforehand. Returning subscribers pay at checkout. [Billing configuration](server/README.md#gptdoc-subscriptions)

## Layout

```
src/                 Vite + React frontend
server/              Express API — auth, data, storage, realtime, AI, cron
database/migrations/ The schema, applied by server/scripts/migrate.ts
docs/                Pilot acceptance, audit trail, backup/restore, legal sign-off
```

`database/migrations` is the application schema source of truth. The migration
runner retains the historical ledger key for these files so an already-migrated
PostgreSQL database does not replay them after the directory rename.

## Local setup

Postgres 16, Node 22, and **npm** — not bun. Two stale bun lockfiles were
removed because CI resolves with `npm ci`, so a tree installed by bun was a tree
nobody tested.

```bash
# Database. The migrating role needs CREATEROLE on a cluster where the
# anon/authenticated/service_role roles do not already exist, or create them
# yourself first.
createdb gptdoc
cd server && cp .env.example .env    # set DATABASE_URL, DATABASE_ADMIN_URL, JWT_SIGNING_KEY
npm ci && npm run migrate

# Optional conventional sample account, patients, appointments, and notes
npm run seed:demo

# API (from server/)
npm run dev                          # http://localhost:8080

# Frontend
cd .. && cp .env.example .env        # set VITE_API_URL
npm ci && npm run dev                # http://localhost:5173
```

The two processes use different ports: the Vite frontend is **5173** and the
Express backend is **8080**. The browser calls the API through
`VITE_API_URL=http://localhost:8080`. The API requires `DATABASE_URL` and a
32-byte-or-longer `JWT_SIGNING_KEY`; copy [server/.env.example](server/.env.example)
to `server/.env` and fill those values before starting it.

## PM2 server deployment

Build the frontend and backend, serve `dist/` through your normal web server,
then run the API with the committed PM2 configuration:

```bash
npm ci
npm run build
cd server
npm ci
npm run migrate
npm run build
cd ..
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

The PM2 process is named `gptdoc-api`, listens on port 9073, restarts on
failure, and reads `server/.env`. A reverse proxy should send API traffic to
`127.0.0.1:9073`; static frontend traffic should be served from `dist/`.

`DATABASE_URL` must be a role that is **not** BYPASSRLS. Row-level security is
the backstop under the application's own authorization, and a superuser
connection silently removes it — every isolation test would pass while testing
nothing.

## Checks

| Command | What it covers |
| --- | --- |
| `npm run typecheck` | Frontend. Points at `tsconfig.app.json`; a bare `tsc --noEmit` at the root compiles **nothing**, because the root config is a solution file with `"files": []` |
| `npm test` | 464 frontend tests |
| `cd server && npm test` | 169 server tests; the database-backed ones skip without `DATABASE_URL` |
| `cd server && npm run check:schema` | Structural invariants: no foreign key to the empty `auth.users` shim, no RLS-enabled table without policies, no PHI-shaped table with RLS off |
| `cd server && npm run eval` | Scores generated SOAP notes against fixtures. Needs server-side `OPENAI_API_KEY` and `AI_GATEWAY_URL` |

CI runs all of these plus a **Database** job that builds the schema from nothing
against a real Postgres on every push. That job exists because the worst defects
here have been schema-shaped and invisible to a typecheck — a foreign key
pointing at an empty table made the store behind the pharmacogenomic prescribing
alerts silently unwritable, and it shipped past a green build.

## Things worth knowing before changing anything

- **PHI disclosure is recorded before it leaves.** Every AI call writes an audit
  row naming the patient before any chart content reaches the gateway, and if
  the record cannot be written the request is refused. `server/src/ai/` — do not
  add an outbound path that skips it.
- **The audit log is hash-chained per clinician.** `audit_logs.prev_hash` /
  `row_hash`. Tables holding patient data opt into the trigger explicitly; one
  added without it is silently unaudited.
- **Authorization is enforced twice.** `server/src/authz/policies.ts` in the
  application, RLS in the database. A new table needs an entry in both, and a
  test asserts the registry covers every table the frontend queries.
- **Some clinical data is still in browser localStorage.** `src/lib/phiStorage.ts`
  is the inventory: what is purged at sign-out, what is not, and why.

## Before anyone sees a patient with this

- **Video visits need a private bridge before anyone uses them.** The default is
  the public `meet.jit.si`, where anyone with the room link joins — no account,
  lobby, password or data-processing agreement. The screen now **refuses to
  start a visit** in that state rather than warning about it; set
  `VITE_JITSI_DOMAIN` to a private deployment or a contracted healthcare video
  provider. `VITE_ALLOW_PUBLIC_BRIDGE=true` re-enables it for demos and must not
  be set where patients are seen.
- **The privacy policy has an unset contact address** and states residency and
  DPA requirements rather than facts. Someone has to supply the real values.
- **Billing modules follow the practice jurisdiction.** Canada is the default
  (`src/lib/jurisdiction.ts`): X12/ERA/CPT screens are hidden unless the
  practice is set to US. The privacy policy is written around PIPEDA and
  provincial health-information acts, not a HIPAA-only product.
- **The deployment is not operationally approved.** PM2 keeps the API process
  alive, but TLS, reverse-proxy configuration, monitoring, backups, DNS,
  credentials, and privacy sign-off remain server-operator responsibilities.
- **Backups run in-process but still need an age key and an off-machine target.**
  Production refuses a plaintext dump. Generate a keypair off the host
  (`age-keygen`), set `BACKUP_AGE_RECIPIENT`, and point `BACKUP_S3_DEST` at a
  second-account bucket. RPO is 24 hours and probably insufficient. See
  [docs/backup-and-restore.md](docs/backup-and-restore.md).
- **The scheduler runs in-process.** It purges expired encounter audio and takes
  the daily backup. `/ops/status` stays degraded until the separate recovery
  host has completed and recorded a current restore drill.

## Docs

- [CHANGELOG.md](CHANGELOG.md) — what reaches the live build, what was reviewed on `main` and dismissed, and why
- [docs/release-candidate.md](docs/release-candidate.md) — stop adding features; the sequence that has to pass
- [docs/tracker.md](docs/tracker.md) — issue #10/#36 resolved; #16/#17 operational; #12 gated; #20 Security tab
- [docs/protect-main.md](docs/protect-main.md) — required branch protection (this agent cannot apply it)
- [docs/legal-signoff.md](docs/legal-signoff.md) — PHIPA, AI agreements, Health Canada, PIA
- [docs/pilot-acceptance.md](docs/pilot-acceptance.md) — ten-encounter dry run, EMR handoff, numeric gates, sign-off
- [docs/ops/deployment-checklist.md](docs/ops/deployment-checklist.md) — tracker #16
- [docs/ops/cron-jobs.md](docs/ops/cron-jobs.md) — tracker #17
- [docs/audit-trail.md](docs/audit-trail.md) — what is audited, and what is not
- [docs/backup-and-restore.md](docs/backup-and-restore.md) — encryption, RPO/RTO, the restore drill
- [docs/incident-response.md](docs/incident-response.md) — breach containment, evidence and recovery
- [docs/standalone-postgres.md](docs/standalone-postgres.md) — standalone PostgreSQL architecture
- [docs/oscar-phase3.md](docs/oscar-phase3.md) — OSCAR connector setup and architecture
- [docs/oscar-phase4-validation.md](docs/oscar-phase4-validation.md) — reliability audit, test evidence, and live qualification checklist
- [SECURITY.md](SECURITY.md) — reporting a vulnerability
