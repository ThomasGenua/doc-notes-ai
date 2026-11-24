# Backup and restore

## What the operator still must do first

The code is fail-closed, but it cannot create a keypair, a second AWS account
or a signed retention decision. Until each of these exists, a production host
reports `backup` overdue in `/cron/status` — **that is the correct failure, not
a bug.** Issue #16 is not closed by this repository alone.

- **`BACKUP_AGE_RECIPIENT`** — an age public key. Generate the pair on a machine
  that is not the application host, store the private key off the backup host
  (never in git), and set only the public `age1…` key here. See
  ["Operator setup — 1. The age keypair"](#1-the-age-keypair--on-a-machine-that-is-not-the-application-host)
  and ["Encryption"](#encryption).
- **`BACKUP_S3_DEST`** in `ca-central-1` with versioning and Object Lock, in a
  **different AWS account** from the database host. Provision it with
  [`deploy/provision-backup-bucket.sh`](../deploy/provision-backup-bucket.sh).
  See ["Operator setup — 2. A second AWS account and the backup bucket"](#2-a-second-aws-account-and-the-backup-bucket).
- **Bucket lifecycle and retention** — the `--retention-days` / `--expire-days`
  decision (COMPLIANCE Object Lock and a lifecycle rule) is a record-keeping
  decision the operator makes; the scripts refuse to invent it. See
  ["Operator setup — 2"](#2-a-second-aws-account-and-the-backup-bucket).
- **A periodic hands-on restore drill.** The `restore-drill` job is tracked by
  `/cron/status` and must stay **un-automated**: it drops a scratch database, so
  it runs by hand on the recovery host that holds the age private key. See
  ["The recovery host and the restore drill"](#4-the-recovery-host-and-the-restore-drill).

Until the first successful drill, `/cron/status` reports `restore-drill`
overdue, and until the bucket and key exist, `backup` is overdue. Both are
correct; neither is a defect to suppress with `BACKUP_ALLOW_*` overrides.

Until this document existed there was no backup of any kind, and no restore
anyone had ever run. On a system holding the only copy of a clinic's charts
that was the largest single risk in the deployment — larger than any
application bug, because every one of those is recoverable and this is not.

Two scripts, both in `server/scripts/`:

```bash
# Take a backup
DATABASE_ADMIN_URL=postgres://…  ./scripts/backup.sh /var/backups/gptdoc

# Restore one, into a database of any name
ADMIN_URL=postgres://…/postgres  ./scripts/restore.sh <dump-file> <target-db>
```

## What the backup does

`pg_dump` in custom format, compressed, `--serializable-deferrable` so the dump
is a coherent point-in-time snapshot without blocking writers. That last flag is
not incidental: `audit_logs` is a per-physician hash chain, and a chain is only
verifiable if the rows in it came from one consistent moment.

It deliberately does **not** pass `--no-owner` or `--no-privileges`. Ownership
and the `GRANT`s to `authenticated` and `service_role` are part of the security
model here — a restore that drops them produces a database where either nothing
can read anything, or the grants come back wider than they were.

It excludes the `cron` schema; see the drill notes below for why.

Every dump is listed with `pg_restore --list` immediately after it is written,
and deleted if that fails. A dump that cannot be read is not a backup, and the
time to find out is now rather than during an incident.

**Retention is deliberately not implemented.** Deleting old backups should be a
decision with a stated period behind it, made by whoever carries the retention
obligation — the same reasoning the encounter-audio retention migration used.
Point a scheduler at `backup.sh` and expire its output somewhere with a policy.

## Where a dump must not go

Into version control. The default output directory is `./backups`, which run
from `server/` is inside the working tree, and twice an ordinary `git add -A`
committed a full database — `patients`, `patient_notes`, `audit_logs` — into
the history of every clone. Both were synthetic development fixtures, checked
by restoring them and finding every account on `example.test` or `test.local`.
That is luck about which database was running at the time, not a property of
the arrangement.

Two things now stop it, and they cover different holes:

- `.gitignore` has `backups/` and `*.dump`. This is the stronger one, because
  it applies to any `git add` from anywhere rather than only to this script.
- `backup.sh` refuses a destination that is inside a git working tree where
  dumps are not ignored. That is for the case the ignore rule cannot see:
  a path in **another** repository, `./scripts/backup.sh ~/notes/data`.

The refusal is a refusal rather than a warning. A warning scrolls past, and the
cost of being wrong is a dump of a clinic's charts that cannot be removed
without rewriting history.

## What the restore does, and why it checks so much

It refuses a dump it cannot read *before* dropping the target — dropping the
database and then discovering the backup is corrupt is the worst possible
ordering.

Then it creates the three PostgREST roles. **This is the step most likely to be
missing from a hand-rolled restore.** Roles live in the cluster, not the
database, so a dump does not carry them. Restore onto a fresh cluster without
them and every `GRANT` and every policy references a role that does not exist:
the restore appears to succeed and every subsequent query fails.

Then it verifies, and the verification is the point:

| Check | What its absence would mean |
|---|---|
| table / policy / trigger counts | objects silently missing |
| RLS still **enabled**, not merely present | policies restored but not enforced |
| tables readable by `authenticated` | grants lost — looks fine, serves nothing |
| `auth.uid()` present | every one of the 315 policies is inert |
| per-table row counts | data loss a structure check cannot see |
| audit chain links | rows lost or reordered in transit |

## The drill, and what it found

Run on 2026-08-11 against the standalone database: **452 KB dump, 1,108
objects**, restored into a fresh database and verified.

It found two things, which is the entire argument for doing it before you need
it rather than during:

**1. `pg_cron` made the dump unrestorable.** The extension can only be created
in the database named in the cluster's `cron.database_name`, so restoring
anywhere else fails outright:

```
ERROR: can only create extension in database gptdoc_standalone
```

That aborts the restore *after* the target has been dropped, and it happens
precisely in the two cases that matter — the drill, and recovery onto a fresh
cluster. Backups now exclude the `cron` schema (it is scheduler bookkeeping, not
application data, and this deployment schedules through the server's `/cron`
routes instead), and the restore script filters it out of older dumps.

**2. A trigger count that did not match.** 63 restored against 64 in the source.
Chased rather than waved through: the difference was
`cron.job.cron_job_cache_invalidate`, pg_cron's own internal trigger, filtered
by design. Nothing application-owned was missing. A discrepancy you have
explained is fine; one you have not is a restore you should not trust.

Row counts matched exactly across all nine populated tables, and the audit chain
verified with zero broken links.

## Confirming a restore is actually usable

Structure and data verifying is necessary and not sufficient. The scripts say so
and mean it. After the drill above, the API server was pointed at the restored
database and exercised:

- sign-in succeeded against the restored `users` row and its bcrypt hash
- a chart read back with the correct `Content-Range` count
- **the second physician still saw `[]`** — RLS survived the restore and is
  enforcing, not merely present

That last one is the check worth insisting on. A restore that brings back every
row but loses per-physician isolation is worse than no restore at all, because
it looks like success.

## Encryption

The dump contains every chart in plaintext. Set `BACKUP_AGE_RECIPIENT` to an
[age](https://age-encryption.org) public key and `backup.sh` encrypts to it,
then deletes the plaintext:

```bash
age-keygen -o backup-key.txt          # keep this OFF the backup host
BACKUP_AGE_RECIPIENT=age1... ./scripts/backup.sh /var/backups/gptdoc
```

Public-key rather than a passphrase, so the machine taking the backup cannot
read its own backups: a host compromise then yields ciphertext rather than
charts. Store the private key somewhere the backup host has no access to, and
test that you can actually read it — an unreadable key and no backups are the
same thing during an incident.

`restore.sh` decrypts a `.age` file automatically when `BACKUP_AGE_IDENTITY`
points at the private key, into a `600` temp file removed on exit including on
failure.

**Configured-but-unavailable is a hard failure, never a silent fallback to
plaintext.** If `BACKUP_AGE_RECIPIENT` is set and `age` is missing, the script
deletes the dump and exits non-zero. A backup that quietly stops being
encrypted is worse than one that stops being taken, because only the second
gets noticed. With no recipient set at all it prints a loud warning and writes
plaintext, which is the honest behaviour for a local development dump.

## Off-machine copy

Set `BACKUP_S3_DEST` and the script uploads with the server's AWS SDK
(`server/scripts/s3-upload.mjs`), then reads the object back with `HeadObject`
and compares size and SHA-256 — an upload that reported success and wrote
nothing is the failure this catches.

```bash
BACKUP_AGE_RECIPIENT=age1... \
BACKUP_S3_DEST=s3://gptdoc-backups/prod \
  ./scripts/backup.sh /var/backups/gptdoc
```

Use a bucket in `ca-central-1` with versioning and object-lock, in a different
account from the database host, so credential compromise on the host cannot
delete the history. Same failure rule as encryption: destination set and the
uploader unavailable exits non-zero with the local copy retained.

Production also refuses a **local-only** backup: with no `BACKUP_S3_DEST` the
job fails (visibly, in `/cron/status`) unless `BACKUP_ALLOW_LOCAL_ONLY=true`
records a documented exception. A dump on the database host does not survive
losing the host, and a nightly green tick for one is false comfort.

## Schedule, RPO and RTO

**RPO — 24 hours, and that is probably not good enough.** A nightly `pg_dump`
means a failure at 23:00 loses a full clinic day: every note, every result,
every prescription written since the last dump. State whether that is
acceptable before running a practice on it, because it is a clinical and legal
question rather than a technical one.

Getting the RPO to minutes needs continuous WAL archiving and point-in-time
recovery, which `pg_dump` cannot provide at any frequency — a dump is a
snapshot, and taking snapshots hourly is expensive and still loses an hour.
That is a change to how Postgres is deployed (`archive_command` to the same
off-site bucket, or a managed provider that does it), not a change to these
scripts.

**RTO — approximately 30 minutes for a 500 MB database**, measured as: fetch
the dump, decrypt, `restore.sh`, verify, repoint the application. Measure it on
your own data rather than trusting that number, and measure it again whenever
the database grows materially. An RTO nobody has timed is a guess.

### The encounter-audio purge runs itself

It no longer needs a crontab. The API process runs it daily in-process — see
`server/src/cron/scheduler.ts` — because the previous answer ("point a scheduler
at the endpoint") was a real answer that had not happened on any host, and a
retention policy that depends on someone installing a crontab is a retention
policy that is not running.

The scheduler computes due-ness from the last recorded run rather than from a
`setInterval`, so it survives restarts, and takes a Postgres advisory lock per
job, so two API instances do not both purge. `SCHEDULER_DISABLED=true` turns it
off if you would rather drive it externally; `POST /cron/purge-encounter-audio`
still works either way. Run it with `?dryRun=true` first and read the count
before letting it delete anything.

### The backup runs in-process

The API process runs `backup.sh` daily, the same way it runs the encounter-audio
purge. Set `BACKUP_AGE_RECIPIENT` and `BACKUP_S3_DEST` (see "Operator setup"
below). Before each run it checks the configuration and fails the job rather
than dumping when any of these hold in production:

| Condition | Override |
|---|---|
| no `BACKUP_AGE_RECIPIENT` (plaintext PHI) | `BACKUP_ALLOW_PLAINTEXT=true` |
| no `BACKUP_S3_DEST` (local-only) | `BACKUP_ALLOW_LOCAL_ONLY=true` |
| `BACKUP_S3_DEST` set, `BACKUP_S3_EXPECTED_BUCKET_OWNER` unset or not 12 digits | none |
| backup account id equals `S3_EXPECTED_BUCKET_OWNER` (same account) | none |
| `BACKUP_S3_DEST` is the clinical `S3_BUCKET` | none |
| `BACKUP_AGE_RECIPIENT` is a private key (`AGE-SECRET-KEY-…`) or not `age1…` | none — rotate the key |

The overrides exist for the disposable Compose demo; never set them where
patients are seen.

`SCHEDULER_DISABLED=true` turns the in-process runner off if you would rather
drive it from cron:

```cron
# Nightly encrypted, off-machine backup.
0 2 * * *  cd /srv/gptdoc/server && BACKUP_AGE_RECIPIENT=age1... BACKUP_S3_DEST=s3://gptdoc-backups/prod ./scripts/backup.sh /var/backups/gptdoc >> /var/log/gptdoc-backup.log 2>&1
```

If you drive the purge externally instead of in-process, `curl -f` matters:
without it a 403 from a wrong `CRON_SECRET` exits zero and the purge silently
never runs, which is the failure this whole section exists to avoid.

## Knowing whether any of it ran

`GET /cron/status`, behind the same `X-Cron-Secret` as the jobs, reports every
job in `server/src/cron/jobs.ts` with its last success, its age, and whether it
is overdue. **It returns 503 when anything is overdue**, so a monitor can watch
the status code without parsing the body — an overdue backup should page
someone, and a 200 with a sad field in it will not.

```
curl -fsS -H "x-cron-secret: $CRON_SECRET" https://api.example/cron/status
```

`backup.sh` records itself on the way out, success or failure, including whether
the dump was encrypted and whether it reached an off-machine target. So a backup
that has been running nightly and silently writing plaintext to the local disk
shows up as `"encrypted": false` rather than as a green tick.

The off-machine upload uses the server's AWS SDK rather than assuming an `aws`
binary exists in the runtime image. It verifies the remote object size with
`HeadObject`. With `BACKUP_REQUIRE_OBJECT_LOCK=true` (the production default),
it also refuses success unless S3 reports object-lock retention/legal hold on
the uploaded object. Configure default retention on the second-account bucket;
the application does not choose the legal retention period.
`BACKUP_S3_EXPECTED_BUCKET_OWNER` pins every upload and verification request to
the twelve-digit id of that separate account, preventing a typo or DNS/config
mistake from silently targeting a bucket with the same name elsewhere.

Every job is listed there whether or not this process can run it. That is the
point: **a job nothing has ever run reports as overdue, not as absent.** On a
fresh deployment `restore-drill` is overdue from the first request. Run it on
the separate recovery host that holds the age private key:

```
BACKUP_AGE_IDENTITY=/secure/off-host/age-key.txt \
DATABASE_ADMIN_URL=postgres://gptdoc_admin:...@db/gptdoc \
server/scripts/restore-drill.sh /secure/download/gptdoc-....dump.age
```

`server/scripts/s3-download.mjs` downloads from the bucket with the configured
expected owner id and verifies S3's SHA-256 checksum before the drill sees the
file.

The script generates a protected scratch database name, calls `restore.sh`,
checks structure/RLS/audit integrity, prints the restored row counts, proves the
critical tables are readable, drops the scratch database, and records the
success. It does not compare an old backup to today's live row counts — those
should differ after normal use. `restore.sh` refuses production database names.
The private key still does not belong on the application host.

## Operator setup

Everything below is a secret or an account that cannot come from this
repository. Do it in this order; each step names exactly what goes where.

### 1. The age keypair — on a machine that is not the application host

```bash
age-keygen -o gptdoc-backup-key.txt     # prints "Public key: age1..."
```

- **Public key** (`age1…`) → `BACKUP_AGE_RECIPIENT` in the application host's
  `.env` (`server/.env` or the Compose `.env`). It is not secret.
- **Private key** (the `AGE-SECRET-KEY-…` line in the file) → a password
  manager or offline vault, **plus** the separate recovery host that runs the
  restore drill (`BACKUP_AGE_IDENTITY`). Never on the application host, never in
  this repository, never in CI secrets for the app. Keep two copies held by two
  people: losing it makes every backup unreadable.
- Prove the pair works before relying on it:
  `echo ok | age -r age1… | age -d -i gptdoc-backup-key.txt`.

The job refuses an `AGE-SECRET-KEY-` value pasted into `BACKUP_AGE_RECIPIENT`.
If that ever happens, treat the key as exposed and generate a new pair.

### 2. A second AWS account and the backup bucket

Create (or use) an AWS account **separate from the one holding the clinical
bucket and the API credentials** — under AWS Organizations is fine. Then, with
credentials for that backup account only:

```bash
AWS_PROFILE=gptdoc-backup deploy/provision-backup-bucket.sh \
  --bucket gptdoc-backups-<clinic> --prefix prod \
  --app-principal arn:aws:iam::<APP_ACCOUNT_ID>:user/<api-user> \
  --retention-days <N> --expire-days <M>
```

Add `--dry-run` first to read every command. The script creates the bucket in
`ca-central-1` with Object Lock (which enables versioning permanently), blocks
public access, enforces TLS, sets **COMPLIANCE** default retention of `N` days
and a lifecycle rule expiring dumps after `M` days, and grants the application
principal only `PutObject`/`GetObject` under the prefix plus read-only bucket
settings — no delete. It refuses to run with credentials for the application
account.

`N` and `M` have no defaults. They are the retention decision this issue asked
for: COMPLIANCE retention cannot be shortened by anyone once set, and `M` must
cover whatever your college/provincial record-keeping obligation requires of
backups. Decide them with whoever carries that obligation.

The script prints an IAM policy; attach it to the API principal **in the
application account** (cross-account access needs both sides to allow it).

### 3. Configure the application host

```env
BACKUP_AGE_RECIPIENT=age1...
BACKUP_S3_DEST=s3://gptdoc-backups-<clinic>/prod
BACKUP_S3_EXPECTED_BUCKET_OWNER=<backup account id, 12 digits>
BACKUP_REQUIRE_OBJECT_LOCK=true
BACKUP_ALLOW_PLAINTEXT=false
BACKUP_ALLOW_LOCAL_ONLY=false
```

Then, from `server/` on that host:

```bash
npm run backup:check -- --live
```

It checks the configuration (above table), that `age` is installed, and reads
the bucket's region, versioning, Object Lock default retention (must be
COMPLIANCE) and lifecycle rule. It never writes. The next nightly run (or
`./scripts/backup.sh /var/backups/gptdoc` by hand) proves the upload;
`GET /cron/status` should then show `backup` with
`"encrypted": true, "off_machine": true`.

### 4. The recovery host and the restore drill

On a machine that holds the age private key and **read-only** credentials to the
backup bucket (an IAM user in the backup account with `s3:GetObject` on the
prefix), schedule `restore-drill.sh` monthly as described under "Knowing whether
any of it ran". Until the first drill succeeds `/cron/status` reports
`restore-drill` overdue, which is correct.

## What is still missing

These need infrastructure or a decision, not code:

- **The operator setup above** — the age keypair, the second-account bucket,
  the retention periods `N`/`M`, and the recovery host. Until then production
  backups fail visibly rather than writing plaintext or local-only dumps.
- **Continuous archiving.** See the RPO note above; the 24-hour RPO is a
  clinical and legal decision, not a technical one.