# Deploying this

> CI **Container images** builds both images, validates Compose/Caddy, tests
> native PDF/OCR tools, and exercises first-boot migrations on a disposable
> database. This is not a production qualification or a privacy attestation.
> The older `bootstrap-env.sh`, `qualify-production.sh`, and `monitor.sh` helpers
> are no longer present; do not rely on historical instructions invoking them.
> Complete the operator checks below and the sign-offs in `pilot-acceptance.md`.

Issue #17.

`docker-compose.yml` at the repo root, with the first-boot role split in
`deploy/initdb/` and a one-shot `migrate` service that applies every
migration then grants `gptdoc_api` membership of `authenticated` /
`service_role`. Prepare `.env` first (do not overwrite an existing file):

```
test ! -e .env && cp deploy/compose.env.example .env
chmod 600 .env
```

For a private checkout, check that the PostgreSQL container can traverse
the read-only `deploy/initdb` mount and read `01-roles.sh` on first boot.
This script reads passwords from the environment. Keep `.env` private.
The API and web images grant their runtime groups read access to the
packaged migration files and public assets during the build.

Replace every placeholder and generate separate database passwords, JWT,
TOTP and cron secrets using the commands in the example. Use URL-safe database
passwords (for example base64url) because Compose embeds them in connection
URLs. Review `AI_GATEWAY_*`, mail, clinical storage and `BACKUP_*` before
starting anything. Set `BACKUP_ALLOW_PLAINTEXT=false` and
`BACKUP_ALLOW_LOCAL_ONLY=false` for any clinical use; the example's true values
are for a disposable demonstration only. Backup keys and the second-account
bucket are set up per "Operator setup" in `docs/backup-and-restore.md`, then
verified with `npm run backup:check -- --live`.

Production uses the TLS overlay:

```
docker compose -f docker-compose.yml -f compose.production.yml config --quiet
# After operator review, on the intended host:
docker compose -f docker-compose.yml -f compose.production.yml up -d --build
```

`config --quiet` validates syntax and required substitutions only. It does not
validate secrets, DNS, residency, mail, backups or clinical authorization. The
operator must verify these explicitly: distinct clinical/backup buckets,
encrypted off-machine backups and a successful restore drill, public TLS and
readiness, outbound mail, and the selected AI processor's approved boundary.
Do not set residency or acknowledgement flags merely to get the API to start.
See `audit-deployment.md` for live alerts/WebSocket checks and
`ops/release-pdf-verification.md` for the current verification limits.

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

The frontend's web server decides two things a static host has to be told
(`deploy/nginx-frontend.conf`). The application answers only at the addresses
it lists: one missing from the list opens from a link inside the app and is a
404 when it is refreshed or opened from a bookmark, as `/mobile-transfer` was.
And `X-Frame-Options` with `frame-ancestors 'self'` keeps other sites from
showing the app inside their own page. `server/src/release/container-layout.test.ts`
checks both against the app's routes.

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

## Pilot tenancy is deliberately solo-clinician

Core chart tables (`patients`, notes, appointments, vitals and prescriptions)
are owned by `physician_id`. Practice membership exists for administrative
modules, but it does not grant a nurse or front-desk account shared access to
those chart rows. Pretending otherwise would produce a clinic where staff see
empty lists rather than the clinician's record.

`PILOT_TENANCY_MODE=solo-clinician` remains the default and the mode a pilot
runs in. Each clinician account is an isolated chart owner. Do not sell or
configure a shared-practice workflow until practice-scoped RLS and matching
application authorization cover the entire clinical record.

### Team coverage (opt-in, one patient at a time)

A deployment that deliberately supports a locum, covering physician, resident,
PA/NP or clinic nurse may set `PILOT_TENANCY_MODE=team-coverage`. This does not
make a practice's charts shared. It lets a practice owner or administrator
grant one account a timed, revocable window on ONE patient's chart:

- a grant lives in `chart_coverage_grants` (migration 0108), with a role of
  `locum`, `covering`, `resident`, `np` or `nurse`, a required reason, and a
  window of at most 90 days;
- `patients.physician_id` never changes, and a grantee write must stay on the
  owner's chart (`private.chart_owner`);
- the owner keeps full access before, during and after the window;
- an expired or revoked grant denies on the next check — there is no cache;
- grants are managed only through `GET/POST/DELETE /practice/coverage-grants`,
  which is owner/administrator-only. The table is not exposed through `/data`.

Operator steps for one clinic:

1. Apply migrations (`cd server; npm run migrate`) so `0108` exists.
2. Set `PILOT_TENANCY_MODE=team-coverage` for that deployment only, and restart.
3. As the practice owner, create the grant:
   `POST /practice/coverage-grants` with `practiceId`, `patientId`,
   `granteeUserId`, `role`, `startsAt`, `endsAt` and `reason`.
4. Revoke early with `DELETE /practice/coverage-grants/:id`.

Solo deployments are unaffected: with no grant rows the coverage policies and
the application predicate add nothing. If a grant row exists while the mode is
`solo-clinician`, the server refuses to boot rather than leaving a clinic that
believes it is covered unable to open the chart.

The bespoke feature routes that filter `physician_id` directly (letters, form
drafting, documents, scribe recordings, visit packets, instructions) remain
owner-only in this change. The chart screens served through `/data` are the
covered surface; widening a feature route requires converting its own
`physician_id` filters to the patient's owner, and that is not done here.

**One deliberate exception: the front desk** (`docs/front-desk.md`). The
practice owner decided to sell office staff seats before that work is done. A
staff member with a paid seat reaches, through `server/src/frontdesk/` and
nothing else, the schedule and patients' contact details of each clinician who
has turned it on themselves: the day's visits, booking and changing them,
registering patients and correcting contact details. No note, recording,
prescription, result, allergy, history or visit note is reachable, every query
names its columns, and every read and change is written to the clinician's
audit log with the staff member as the actor. Row-level security is not
widened: those routes check the seat and the clinician's permission in the
same transaction as the write, on the admin connection. The privacy impact
assessment for the pilot assumes solo-clinician charts and must be updated
before staff seats are sold.

## Migration sequencing

Migrations run from `server/`:

```
npm run migrate
```

The runner applies `server/migrations/0001`, then every `database/migrations/*`
in filename order, then `server/migrations/0002+`. It records a checksum per
file; **editing an applied migration is a hard error**, which is deliberate and
has caught a real mistake in this repository.

The image compiles operations tools to `dist/ops/scripts/`. Its migrate
entrypoint runs `migrate.js` then `grant-runtime-roles.js`, with `SERVER_ROOT`
and `REPO_ROOT` set to `/app`. `deploy/initdb/01-roles.sh` runs only on a new
Postgres volume. Existing databases require deliberate operator migrations;
never delete a clinical database volume to rerun initialization.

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
| `AI_CANADA_ROUTE=aws` with `AI_CANADA_DATA_TERMS_CONFIRMED=true` ([setup](canadian-ai-route.md)), or another assessed `AI_GATEWAY_URL` and its key | Text AI returns 503, which is the intended degraded state. Production refuses DeepSeek |
| The same route, or `AI_TRANSCRIBE_URL` and its key, or `AI_TRANSCRIBE_PROVIDER=deepgram` with `DEEPGRAM_API_KEY` and `DEEPGRAM_API_URL` | Transcription returns 503 |
| `BACKUP_AGE_RECIPIENT` | **Backups are written as plaintext PHI** |
| `BACKUP_S3_DEST` | Backups exist only on the machine that made them |
| `RESEND_API_KEY` / `MAIL_FROM` | Production refuses to drop password-reset mail |
| `APP_URL` | Server refuses to start. A wrong value sends reset and verify links to the wrong place |
| `API_URL` | Server refuses to start. A wrong value breaks Google sign-in and the unsubscribe link in reminder emails |
| `S3_BUCKET` / `S3_EXPECTED_BUCKET_OWNER` | Clinical uploads refuse in production |

`S3_BUCKET` and `BACKUP_S3_DEST` must be different buckets. Encounter audio and
age-encrypted dumps do not share lock or lifecycle rules; qualification
refuses a shared bucket, and the API refuses a clinical upload into the backup
destination.

Rules that follow from the code rather than from taste:

- **`JWT_SIGNING_KEY` rotation invalidates every session.** There is no key-id
  in the tokens, so a rotation is a forced global sign-out. Do it deliberately.
- **`VITE_*` values are compiled into the frontend bundle.** They are public.
  Never put a secret behind that prefix — `.env.example` says the same thing at
  more length.
- Mount secrets as files or inject them at runtime; do not bake them into an
  image layer, where they persist in the image history.
- The copied `.env` is not a secret store. Restrict its permissions and use
  the deployment's secret manager where available; it is excluded from Docker
  build contexts along with private keys, database dumps and local logs.

## The clinical bucket needs a CORS rule

The browser talks to the bucket directly. The API only signs the URLs
(`/storage/upload-url`, `/storage/download-url`); the recording upload, the
stored-audio download and the document uploads are then plain `fetch` calls from
the app's origin to the bucket's origin. Without a CORS rule on the bucket the
browser blocks them, and nothing on the server side notices: the API never sees
the request, so there is no error in its log. The symptom is an upload that
fails with a generic network error in the browser console, on a recording whose
audio then stays on the device.

Set it once on `S3_BUCKET` (not on the backup bucket), with the app's own origin
— the value of `APP_URL` — and nothing wider:

```json
{
  "CORSRules": [
    {
      "AllowedOrigins": ["https://app.example.ca"],
      "AllowedMethods": ["PUT", "GET", "HEAD"],
      "AllowedHeaders": ["Content-Type", "x-amz-server-side-encryption", "x-amz-checksum-sha256", "If-None-Match"],
      "ExposeHeaders": ["ETag"],
      "MaxAgeSeconds": 3000
    }
  ]
}
```

```sh
aws s3api put-bucket-cors --bucket "$S3_BUCKET" --cors-configuration file://bucket-cors.json
```

`x-amz-server-side-encryption` has to be an allowed header because the upload is
signed with it (see `/storage/upload-url`); a rule that allows only
`Content-Type` fails the preflight. A wildcard origin would let any page that
obtains a presigned URL use it from a browser, so list the origin explicitly.

Check it from outside the app, using your real origin and any object key under
the bucket:

```sh
curl -sS -i -X OPTIONS "https://<bucket-endpoint>/<key>" \
  -H "Origin: https://app.example.ca" \
  -H "Access-Control-Request-Method: PUT" \
  -H "Access-Control-Request-Headers: content-type,x-amz-server-side-encryption,x-amz-checksum-sha256,if-none-match"
```

The response must carry `Access-Control-Allow-Origin` with your origin and
`Access-Control-Allow-Methods` including `PUT`. This cannot be verified from
the repository: the end-to-end suite runs against a local object store whose
CORS is configured by the test harness, so a green run says nothing about the
production bucket. Record the check in the go-live evidence.

## Rate-limit sizing for a clinic (issue #36)

A clinic has ONE public IP: every workstation shares it. So request ceilings
on signed-in traffic are per clinician, and only the routes with no clinician
yet (sign-in, refresh, registration, public pages) are keyed on the address.
The global ceiling also caps each address at ten times its per-clinician
number, so one machine cannot multiply its budget by signing in as many
accounts. The failure-counting controls (per-account lockout, per-address
failure ceiling) are the brute-force defence and need no tuning. The REQUEST
ceilings are capacity numbers, and the defaults assume a small practice:

| Variable | Default | Sized for | Guidance |
|---|---|---|---|
| `RATE_LIMIT_MAX_PER_MINUTE` | 300 | ~20 page loads/min per clinician; 3,000/min per address | a dashboard load is a dozen queries; raise if one clinic address has more than ~10 staff working at once |
| `LOGIN_REQUESTS_PER_MINUTE` | per-minute since #37 | a Monday-morning arrival wave | raise only if a real clinic hits it while signing in normally |
| `REFRESH_REQUESTS_PER_MINUTE` | 120 | ~6 app boots/min × 20 staff | every reload and every new tab posts one; see below |
| `CONNECTED_WORKFLOW_REQUESTS_PER_MINUTE` | 30 | a clinician's explicit connected-workflow writes per minute | `/clinical/connected/:group/:action` costs are bucketed in `connected/rate-policy.ts`; raise the three together only if a real clinic hits them |
| `CONNECTED_AUTOSAVE_REQUESTS_PER_MINUTE` | 120 | connected-workflow autosaves per minute | separate from reads so an autosave draft loop does not spend the read budget |
| `CONNECTED_READ_REQUESTS_PER_MINUTE` | 120 | connected-workflow reads per minute | the end-to-end suite raises this (and the two above) on its test server only |
| `AUTH_ANONYMOUS_REQUESTS_PER_HOUR` | 30 | a clinic onboarding its staff from one connection | per address, over registration, verification, password reset and magic link together; each email or token separately stays at 5/hour, which is the anti-mail-bombing and token-guessing control |

Registration, email verification, password reset and magic-link sign-in were
5/hour per address — five for a whole building. They are now 5/hour per
email (or per single-use token), wherever the requests come from, with only
the looser per-address ceiling above shared across the clinic.

`/auth/refresh` was missed by this sweep and kept the old shape until it was
found from the other side — the end-to-end suite crossed 60 refreshes inside
one window on a fast runner and the last spec to ask was refused. It had been
`limiter(60, 15 * 60_000)`, hard-coded at the route: four refreshes a minute
for a whole clinic, on the endpoint every page boot calls because the access
token lives in memory. A clinic that ran out did not see a rate-limit message.
The route clears the refresh cookie on any failure, so what happened instead
was that people were signed out mid-clinic, in threes and fours, for no reason
visible to them.

Worth keeping in mind when reading the rest of this table: a ceiling that is
never reached in testing and is shared across a building is the one that fails
first in a real clinic, and it fails as something other than a rate limit.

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

`/ops/status` adds database size and redacted failed-login counts to the
scheduled-job state without exposing addresses or account names.

A job that fails is tried again an hour later, or at its usual pace if it runs
more often than that. A run in which everything failed (every reminder refused by
the mail provider, every deletion refused by the bucket) is recorded as a
failure, so the job goes overdue and the monitor reports it. When only some items
failed the run counts, and the numbers are in its `detail`.

`/ready` asks the database as both of the roles the server uses. Signing in uses
the admin one, so a wrong password in `DATABASE_ADMIN_URL` alone shows up here.

**Stopping the server.** It finishes the requests it is holding first, and an AI
draft can take two minutes. `compose.production.yml` allows for that. Under PM2
set `kill_timeout: 150000`; its default kills the process after 1.6 seconds and
cuts off whatever was being generated or saved.

### External monitor (`deploy/monitor.mjs`)

One dependency-free Node script checks the frontend (HTTP 200 **and** the app
shell, so a proxy error page answering 200 still fails), `/health`, `/ready`,
`/ops/status` when `CRON_SECRET` is set (sent over HTTPS only), TLS certificate
expiry, and optionally free disk space. It never signs in and never reads chart
data. Everything is configured from the environment — never commit the
webhook URL or the cron secret:

| Variable | Meaning |
| --- | --- |
| `MONITOR_APP_URL`, `MONITOR_API_URL` | Origins to check (HTTPS; HTTP only for loopback) |
| `CRON_SECRET` | Optional; adds `/ops/status` (overdue backups, failed sign-in spikes) |
| `MONITOR_WEBHOOK_URL` | Optional HTTPS webhook; payload has `text` and `content`, so Slack, Teams, Mattermost and Discord accept it |
| `MONITOR_STATE_FILE` | Optional; alert only when the set of failing checks changes, including a recovery message |
| `MONITOR_TLS_WARN_DAYS` | Default 14 |
| `MONITOR_DISK_PATH`, `MONITOR_DISK_MIN_FREE_PERCENT` | Optional disk check on the host it runs on; default 10% |

Each overdue job is a check of its own (`job backup`, `job restore-drill`), and
so is the failed sign-in warning. That is what lets a second problem raise an
alert while a first is still open: the restore drill is overdue on a new
deployment until someone runs one, and the backup stopping must still be heard.

Exit code 0 = all passing, 1 = something failing, 2 = configuration error.
Run it every 5 minutes from a machine that is **not** the API host, for
example with a systemd timer or cron whose environment file is readable only
by the monitoring user:

```cron
*/5 * * * * set -a; . /etc/gptdoc/monitor.env; set +a; node /opt/gptdoc/deploy/monitor.mjs >> /var/log/gptdoc-monitor.log 2>&1
```

Run a second copy on the API host with only `MONITOR_DISK_PATH` and
`MONITOR_API_URL=http://127.0.0.1:8080` for disk pressure.

**GitHub backstop.** `.github/workflows/uptime.yml` runs the same script every
15 minutes against the repository variables `MONITOR_APP_URL` and
`MONITOR_API_URL`, posting to the optional `MONITOR_WEBHOOK_URL` repository
secret. It skips when the variables are unset and does not check
`/ops/status`, because `CRON_SECRET` should not leave the hosting side.

**Frontend errors** are already reported: `src/lib/errorTracker.ts` posts a
fixed category code and build revision (never messages, stacks or URLs) to
`POST /client-errors`, which logs a `client error` warning line. Alert on a
rise in those lines in the host's log collector.

Compose uses Docker's `local` logging driver with bounded rotation, so logs
survive process/container restarts without filling the disk. The production
operator must still collect the Docker host's log store off-host according to
its retention policy; a webhook alert is not a log archive.

Force one failure before sign-off (for example, temporarily use a wrong API
host) and confirm the named responder actually receives the page. A configured
webhook nobody has seen fire is not monitoring.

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

Point-in-time recovery is configured in `compose.production.yml` and shipped by
`deploy/wal-archive.sh`; the RPO target is five minutes with
`archive_timeout=300`. A repository configuration is not evidence that the host
timer runs — the operator steps and the drill are in
`docs/backup-and-restore.md#continuous-wal-archiving-point-in-time-recovery`.

## Staging

There is no staging environment, and a green **Container images** CI job is
not a staging deploy — it exercises synthetic container checks, not live care. When there is a
staging host, the thing worth insisting
on is that it uses **the same role split and the same `ENFORCE_DATABASE_RLS`
setting as production** — a staging database where the API connects as a
superuser tests a different security model from the one that ships, and will
report everything as working.
