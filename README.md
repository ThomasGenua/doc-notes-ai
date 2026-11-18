# GPTDoc

Ontario-first ambient documentation companion for independent clinicians.
For unsigned Windows/macOS development packaging and telehealth audio capture,
see [desktop/README.md](desktop/README.md). Ontario evidence checks and the
remaining external approvals are in [docs/regulatory/ontario-readiness.md](docs/regulatory/ontario-readiness.md).
Scribing-focused, solo-clinician, clinical AI off by default. Not a
replacement EMR and not operationally certified.

The [connected visit workbench](docs/connected-visit-workbench.md) covers unified
visit status, focused source review, explicit PubMed research, synthetic pilot
rehearsal and development-only phone-microphone pairing. PS Suite support remains
manual export; no live TELUS connector is enabled.

**This is not production software.** `main` is not currently pilot-ready.
See [docs/release-candidate.md](docs/release-candidate.md) for the sequence
that has to pass before real patients, and [Before anyone sees a patient with
this](#before-anyone-sees-a-patient-with-this) for the operational list.

## Layout

```
src/                 Vite + React frontend
server/              Express API — auth, data, storage, realtime, AI, cron
supabase/migrations/ The schema. Replay count is the number of `*.sql` files in this directory (currently 113), applied by server/scripts/migrate.ts
docs/                Pilot acceptance, audit trail, backup/restore, legal sign-off
```

`supabase/migrations` keeps its name for a reason: it is the schema's source of
truth and the runner replays it by path, so renaming the directory would make an
already-migrated database re-run every file. There is no Supabase project — the name
is history, not a dependency.

## Running it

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

# API
npm run dev                          # :8080

# Frontend
cd .. && cp .env.example .env        # set VITE_API_URL
npm ci && npm run dev                # :5173
```

`DATABASE_URL` must be a role that is **not** BYPASSRLS. Row-level security is
the backstop under the application's own authorization, and a superuser
connection silently removes it — every isolation test would pass while testing
nothing.

### Local AI provider (drafting)

GPTDoc treats notes as PHI, so note drafting defaults to a **local** LM Studio
Qwen model and never sends clinical text to a US-hosted API unless you point it
there. Three server-side variables control the OpenAI-compatible chat path
(`server/src/ai/providers.ts`):

| Variable | Default (LM Studio, local) | Notes |
| --- | --- | --- |
| `AI_BASE_URL` | `http://127.0.0.1:1234/v1` | The client POSTs to `$AI_BASE_URL/chat/completions` |
| `AI_MODEL` | `qwen3.8-9b-distill` | Model requested for every chat function |
| `AI_API_KEY` | `lm-studio` | Bearer key; LM Studio accepts the placeholder |

An optional `AI_PRO_MODEL` selects a distinct stronger model for the
"pro"-tier functions (note-grounding audit, follow-up extraction, evidence
search); it defaults to `AI_MODEL`, which is all a local single-model
deployment needs.

Start LM Studio with the Qwen model loaded and the server running on
`127.0.0.1:1234`, and drafting works with no further configuration. To use
**Ollama Cloud DeepSeek V4 Pro** instead, set in `server/.env`:

```bash
AI_BASE_URL=https://ollama.com/v1
AI_MODEL=deepseek-v4-pro:cloud
AI_API_KEY=<your Ollama key>
```

These three are the canonical names; the legacy `AI_GATEWAY_URL` /
`AI_GATEWAY_API_KEY` are still honoured as a fallback for existing deployments.
`AI_API_KEY` belongs only on the server — never in a `VITE_*` variable, a
frontend bundle, or a committed `.env` file.

The **"rewrite in plain language for the patient"** action (an after-visit
summary, `after-visit-summary` in `server/src/ai/registry.ts`, and the "Summary
for the patient" starter in the write-from-visit card) runs through the same
provider layer and is clearly labelled a draft the clinician edits before
anything is saved, printed, or sent — nothing is finalized without the
clinician accepting the draft.

## Checks

| Command | What it covers |
| --- | --- |
| `npm run typecheck` | Frontend. Points at `tsconfig.app.json`; a bare `tsc --noEmit` at the root compiles **nothing**, because the root config is a solution file with `"files": []` |
| `npm test` | 1063 frontend tests |
| `cd server && npm test` | 411 server tests; the database-backed ones skip without `DATABASE_URL` |
| `cd server && npm run check:schema` | Structural invariants: no foreign key to the empty `auth.users` shim, no RLS-enabled table without policies, no PHI-shaped table with RLS off |
| `cd server && npm run eval` | Scores generated SOAP notes against fixtures. Needs `AI_GATEWAY_API_KEY` |

CI runs all of these plus a **Database** job that builds the schema from nothing
against a real Postgres on every push. That job exists because the worst defects
here have been schema-shaped and invisible to a typecheck — a foreign key
pointing at an empty table made the store behind the pharmacogenomic prescribing
alerts silently unwritable, and it shipped past a green build.

For candidate-specific evidence, `npm run check:pilot-release` in `server`
reuses the local check runner and combines its results with scoped synthetic
metrics and separately recorded operational/clinical approvals. Missing or
stale evidence stays blocking; a report does not authorize clinical use. See
[docs/pilot-release-report.md](docs/pilot-release-report.md), including the
Bash/Windows prerequisites and the evidence-only continuation mode.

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
  be set where patients are seen. [`docs/video-bridge.md`](docs/video-bridge.md)
  sets up a self-hosted Jitsi where the API mints each clinician a room token
  and patients wait in a lobby.
- **The privacy policy has an unset contact address** and states residency and
  DPA requirements rather than facts. Someone has to supply the real values.
- **Billing modules follow the practice jurisdiction.** Canada is the default
  (`src/lib/jurisdiction.ts`): X12/ERA/CPT screens are hidden unless the
  practice is set to US. The privacy policy is written around PIPEDA and
  provincial health-information acts, not a HIPAA-only product.
- **The deployment is code-complete, not operationally approved.**
  `docker-compose.yml` plus `compose.production.yml` provide Postgres,
  migrations, API, frontend and automatic TLS. CI builds the images.
  `deploy/qualify-production.sh --run` must still pass on the real host, and
  DNS, credentials and the sign-offs in `docs/pilot-acceptance.md` are external
  prerequisites.
- **Backups run in-process but still need an age key and an off-machine target.**
  Production refuses a plaintext dump. Generate a keypair off the host
  (`age-keygen`), set `BACKUP_AGE_RECIPIENT`, and point `BACKUP_S3_DEST` at a
  second-account bucket. RPO is 24 hours and probably insufficient. See
  [docs/backup-and-restore.md](docs/backup-and-restore.md).
- **The scheduler runs in-process.** It purges expired encounter audio and takes
  the daily backup. `/ops/status` stays degraded until the separate recovery
  host has completed and recorded a current restore drill.

## Docs

- [docs/release-candidate.md](docs/release-candidate.md) — stop adding features; the sequence that has to pass
- [docs/clinic-practice-workflows.md](docs/clinic-practice-workflows.md) — shared follow-up, caregiver consent, staff preparation, pharmacy requests and remaining integration gates
- [docs/appointment-csv-import.md](docs/appointment-csv-import.md) — documented CSV contract, clinician review, timezone validation and retry-safe appointment-book imports
- [docs/tracker.md](docs/tracker.md) — current GitHub issue mapping, code changes versus operator work
- [docs/pilot-release-report.md](docs/pilot-release-report.md) — candidate-bound local checks, external evidence and reusable reports
- [docs/protect-main.md](docs/protect-main.md) — required branch protection (this agent cannot apply it)
- [docs/legal-signoff.md](docs/legal-signoff.md) — PHIPA, AI agreements, Health Canada, PIA
- [docs/pilot-acceptance.md](docs/pilot-acceptance.md) — ten-encounter dry run, EMR handoff, numeric gates, sign-off
- [docs/ops/deployment-checklist.md](docs/ops/deployment-checklist.md) — tracker #16
- [docs/ops/cron-jobs.md](docs/ops/cron-jobs.md) — tracker #17
- [docs/audit-trail.md](docs/audit-trail.md) — what is audited, and what is not
- [docs/backup-and-restore.md](docs/backup-and-restore.md) — encryption, RPO/RTO, the restore drill
- [docs/incident-response.md](docs/incident-response.md) — breach containment, evidence and recovery
- [docs/migration-to-standalone-postgres.md](docs/migration-to-standalone-postgres.md) — how the Supabase dependency was removed
- [SECURITY.md](SECURITY.md) — reporting a vulnerability
