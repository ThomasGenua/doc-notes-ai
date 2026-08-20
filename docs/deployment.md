# Deploying this

> ⚠️ **The container images here have never been built**, and no deployment
> target exists. `docker build` has not run once; the migration sequencing
> below has never been exercised against two versions of the application at
> once.
>
> A few things underneath were checked natively rather than assumed: the server
> compiles to `dist/index.js` and boots from it under `NODE_ENV=production`,
> `/ready` answers 200, the `HEALTHCHECK` command in `server/Dockerfile` exits 0
> verbatim, and every migration applies from an empty database with the schema
> invariants passing. What is unverified is everything about the images
> themselves and everything about a real deploy.
>
> The rest of this repository is careful about the difference between verified
> and assumed — the CI job that builds the schema from nothing, the restore
> drill, the end-to-end suite that found two defects on its first run. This
> document is on the other side of that line, and labelling it is the only
> honest thing to do with it. Expect to fix something on the first build.
>
> Whoever runs it first: delete this banner, and record what was wrong.

Issue #17.

A parse-validated (never executed — see the banner) `docker-compose.yml` sits
at the repo root, with the first-boot role split in `deploy/initdb/`. It
encodes the sequencing this document describes; migrations still run from a
checkout, which is the path CI verifies from an empty database on every push.

## What runs

Three processes and one database.

| Piece | What it is | Notes |
|---|---|---|
| `server/` | Express API on 8080 | Also runs the in-process scheduler; see below |
| `dist/` | Static frontend build | Any static host or CDN; `VITE_API_URL` is baked in at build time |
| Postgres 16 | The record | RLS is load-bearing — see the role split below |

The API also runs scheduled maintenance in-process (`SCHEDULER_DISABLED=true`
turns it off). **Run exactly one instance with the scheduler enabled, or accept
that the advisory locks are what stop two of them purging simultaneously** —
they do, but the cheaper arrangement is one worker.

## The role split is not optional

Two database logins, and the distinction is the security model:

```sql
CREATE ROLE gptdoc_admin LOGIN PASSWORD '…' BYPASSRLS CREATEDB CREATEROLE;
CREATE ROLE gptdoc_api   LOGIN PASSWORD '…';   -- NOT bypassrls, NOT superuser
GRANT authenticated, service_role TO gptdoc_api;
```

`DATABASE_URL` must point at `gptdoc_api`. If it points at a BYPASSRLS role,
every row-level policy in the schema stops applying and cross-tenant isolation
silently disappears — the application authorization layer still holds, but the
defence in depth behind it is gone and nothing reports that. The CI database
job exists to keep this honest and runs as the non-BYPASSRLS role for exactly
that reason.

`DATABASE_ADMIN_URL` points at `gptdoc_admin` and is used only where there is
no user to scope by: login, registration, password reset, and the scheduled
jobs that span every physician.

## Migration sequencing

Migrations run from `server/`:

```
npm run migrate
```

The runner applies `server/migrations/0001`, then every `supabase/migrations/*`
in filename order, then `server/migrations/0002+`. It records a checksum per
file; **editing an applied migration is a hard error**, which is deliberate and
has caught a real mistake in this repository.

Deploy order matters and the safe pattern is expand/contract:

1. **Expand.** Ship a migration that only adds — new columns nullable or with
   defaults, new tables, new indexes. The currently-running application must
   keep working against it unchanged.
2. **Deploy the application.**
3. **Contract**, in a *later* release. Drop the old column, tighten the
   constraint, remove the compatibility shim.

Running a contracting migration in step 1 breaks the instances still serving
traffic from the previous release. There is no automated check for this yet;
it is a review question.

**Roll back by rolling forward.** There are no down-migrations, and adding them
would be worse than their absence: a down-migration that drops a column throws
away data written since it was added, and on this schema that is clinical
records. To undo a bad release, deploy the previous application image — which,
because of expand/contract, still runs against the newer schema — and write a
new migration if the schema itself must change.

## Secrets

Nothing in this repository holds one, and nothing should.

| Variable | What breaks without it |
|---|---|
| `JWT_SIGNING_KEY` | Server refuses to start (32-byte minimum, enforced in config.ts) |
| `TOTP_ENCRYPTION_KEY` | Two-factor enrolment |
| `DATABASE_URL` / `DATABASE_ADMIN_URL` | Everything |
| `CRON_SECRET` | `/cron/*` fails closed — every scheduled route refuses |
| `AI_GATEWAY_API_KEY` | AI features return 503, which is the intended degraded state |
| `BACKUP_AGE_RECIPIENT` | **Backups are written as plaintext PHI** |
| `BACKUP_S3_DEST` | Backups exist only on the machine that made them |

Rules that follow from the code rather than from taste:

- **`JWT_SIGNING_KEY` rotation invalidates every session.** There is no key-id
  in the tokens, so a rotation is a forced global sign-out. Do it deliberately.
- **`VITE_*` values are compiled into the frontend bundle.** They are public.
  Never put a secret behind that prefix — `.env.example` says the same thing at
  more length.
- Mount secrets as files or inject them at runtime; do not bake them into an
  image layer, where they persist in the image history.

## Rate-limit sizing for a clinic (issue #36)

Every request ceiling is keyed on the client's public IP, and a clinic has
ONE: every workstation shares it. The failure-counting controls (per-account
lockout, per-address failure ceiling) are the brute-force defence and need no
tuning. The REQUEST ceilings are capacity numbers, and the defaults assume a
small practice:

| Variable | Default | Sized for | Guidance |
|---|---|---|---|
| `RATE_LIMIT_MAX_PER_MINUTE` | 300 | ~20 page loads/min per clinic | ~15 × concurrent staff; a dashboard load is a dozen queries |
| `LOGIN_REQUESTS_PER_MINUTE` | per-minute since #37 | a Monday-morning arrival wave | raise only if a real clinic hits it while signing in normally |

Failure counters live in Postgres and mean the same thing behind any number of
API instances; the request ceilings are per-process, so N instances allow ~N×
the number. Run one instance, or divide the target by instance count.

## Monitoring

Two endpoints, answering different questions, and a load balancer needs the
second one:

- **`GET /health`** — liveness. Touches nothing external. A restart policy keyed
  on this will not cycle the process over a dependency a restart cannot fix.
- **`GET /ready`** — readiness. Runs `SELECT 1`. Returns 503 when the database
  is unreachable, which drains the instance without killing it, so it can ride
  out a database restart. Verified by stopping Postgres under a running server.

And one that is not a probe:

- **`GET /cron/status`** — requires `X-Cron-Secret`. **Returns 503 when any
  scheduled job is overdue**, so a monitor can watch the status code without
  parsing the body. On a fresh deployment `backup` and `restore-drill` are
  overdue from the first request and stay that way until something records a
  run — that is the correct answer, not a bug.

Point an external monitor at all three. `/ready` from inside the network,
`/cron/status` on a slower interval with the secret, and alert on the 503.

What is missing: logs and metrics go to stdout and nowhere else
(`server/src/observability/routes.ts` writes client-reported errors to the same
place). Shipping them somewhere durable is unfinished work, and a log line is
not an alert.

## Backups

`server/scripts/backup.sh` and `restore.sh` are drill-verified and record
themselves in `scheduled_job_runs`, so `/cron/status` reports the backup
overdue until one succeeds.

What is still unconfigured, and cannot be done from a repository:

- an **`age` keypair** — the private key must live somewhere the backup host
  cannot reach, which is precisely why it is not generated here
- an **off-machine bucket** in a second account, versioned and object-locked
- a **schedule** — the crontab is in `docs/backup-and-restore.md`
- **lifecycle retention**, and a **periodic restore drill**

Point-in-time recovery is not set up at all. The RPO is a nightly dump, so a
failure at 23:00 loses a clinic day; getting to minutes needs WAL archiving,
which is a change to how Postgres is deployed rather than to these scripts.
That is a clinical and legal decision — see the RPO note in
`docs/backup-and-restore.md`.

## Staging

There is no staging environment. When there is one, the thing worth insisting
on is that it uses **the same role split and the same `ENFORCE_DATABASE_RLS`
setting as production** — a staging database where the API connects as a
superuser tests a different security model from the one that ships, and will
report everything as working.
