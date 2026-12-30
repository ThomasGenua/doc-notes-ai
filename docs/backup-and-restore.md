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
- **A local WAL archive and a host timer.** `archive_mode=on` writes segments to
  a directory owned by the postgres user; `deploy/wal-archive.sh` ships them
  encrypted and prunes them. Neither the directory nor the timer can be created
  from this repository. See
  ["Continuous WAL archiving"](#continuous-wal-archiving-point-in-time-recovery)
  and ["Operator setup — 4"](#4-continuous-wal-archiving-on-the-database-host).
- **A periodic hands-on restore drill.** Two drills exist: the dump drill
  (`server/scripts/restore-drill.sh`, tracked by `/cron/status`) and the
  point-in-time drill (`deploy/restore-drill.sh`, which writes the marker
  `npm run backup:check` reads). Both are **un-automated** by design. The PITR
  drill starts a scratch container and must never be pointed at production. See
  ["The point-in-time drill"](#the-point-in-time-drill).

Until the first successful drill, `/cron/status` reports `restore-drill`
overdue, and until the bucket and key exist, `backup` is overdue. Both are
correct; neither is a defect to suppress with `BACKUP_ALLOW_*` overrides.

Until this document existed there was no backup of any kind, and no restore
anyone had ever run. On a system holding the only copy of a clinic's charts
that was the largest single risk in the deployment — larger than any
application bug, because every one of those is recoverable and this is not.

The nightly dump pair, both in `server/scripts/`:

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

**A failed run leaves little behind.** A dump is written as
`partial-gptdoc-….dump` and renamed once it has been read back, so an unfinished
one is never mistaken for the newest backup; it is deleted whatever stopped the
run. When the upload fails the finished copy stays on the host, with an empty
`.unshipped` file beside it, and only the two newest of those are kept. The
in-process job tries again after an hour rather than every five minutes.

**Dump retention is opt-in.** Set `BACKUP_KEEP_DUMPS` to the number of days the
retention obligation states (a whole number, 1 or more). After each successful
backup `backup.sh` removes local `gptdoc-*.dump` / `gptdoc-*.dump.age` files
older than that; leaving it unset keeps every dump. The period is still the
operator's decision - the code only carries it out. Off-machine copies are
expired by the bucket's object-lock retention, not by this script. (The
separate WAL archive has its own explicit retention; see "Continuous WAL
archiving" below.)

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
age-keygen -pq=false -o backup-key.txt   # keep this OFF the backup host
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

**RPO target — five minutes.** The nightly dump is still taken, but it is no
longer the recovery point. PostgreSQL archives WAL continuously with
`archive_timeout = 300`, which forces a segment switch every five minutes even
when the clinic is idle. A failure therefore loses at most the transactions
since the last archived segment, not a full clinic day.

Five minutes is the target at the database. The off-account copy adds the
shipper interval: `deploy/wal-archive.sh` runs from a host timer, so set that
timer to every minute if a remote-only recovery must also hold the five-minute
number. Without the shipper running, the archive survives a dropped table but
not the loss of the host — which is the case the second account exists for.

**RTO target — 30 minutes for a 500 MB database**, measured as: restore the
latest base backup, replay WAL to the declared timestamp, run the sanity
queries, verify, repoint the application. The drill prints its own wall time;
measure it on your own data rather than trusting that number, and measure it
again whenever the database grows materially. An RTO nobody has timed is a
guess.

The previous 24-hour number is what a nightly dump alone provides. Whether five
minutes is acceptable remains a clinical and legal decision; what changed is
that the engineering answer is now in the repository instead of deferred.

### Continuous WAL archiving (point-in-time recovery)

| File | What it does |
|---|---|
| `deploy/pg-archive-wal.sh` | `archive_command`: validates `%f`, copies `%p` into the local archive under a temporary name, then renames it |
| `deploy/postgres/pitr.conf` | The four settings for a standalone PostgreSQL server |
| `compose.production.yml` | Applies the same settings to the Compose `postgres` service |
| `deploy/wal-archive.sh` | Weekly `pg_basebackup`, encrypted shipping, `pg_archivecleanup` retention |
| `deploy/restore-drill.sh` | Scratch-container PITR drill and the marker `backup:check` reads |

`wal_level=replica` and `archive_mode=on` are restart settings;
`archive_timeout=300` can be reloaded. The archive directory is **local and
plaintext**, exactly as the data directory is. Nothing leaves the host except
the age-encrypted objects `wal-archive.sh` uploads to `BACKUP_S3_DEST` (the
existing separate-account bucket) or, when that is unset, to
`WAL_ARCHIVE_REMOTE` through `rclone`. There is no upload path that silently
falls back to local-only.

`deploy/wal-archive.sh` takes a base backup at most every
`WAL_BASE_BACKUP_INTERVAL_DAYS` (default 7), ships every WAL segment and
timeline history file that has not been shipped yet, then runs
`pg_archivecleanup` with the oldest retained base backup's start WAL. Retention
must be at least the base-backup interval; the script refuses a shorter one
because it would prune the only restorable backup before its replacement
exists. Shipped objects are tracked with markers under `.shipped`, so running
the timer every minute does not create a new S3 version of the same object.

`restore_command` is deliberately **not** in the running configuration. Only the
scratch cluster the drill builds gets one:

```
restore_command = 'cp /wal-archive/%f %p'
recovery_target_time = '2026-11-26 14:30:00+00'
recovery_target_action = 'promote'
```

An `archive_command` that fails leaves segments in `pg_wal` and eventually stops
the database. The usual cause is the directory not being writable by the
postgres user (it must be owned by uid 999 in the Compose image). `SELECT * FROM
pg_stat_archiver` shows `failed_count` and `last_failed_time`; `npm run
backup:check` fails on a failure that is newer than the last success.

### The point-in-time drill

Run this monthly on a host that can read the archive — the recovery host, or a
copy of the archive there. It needs no production connection string and refuses
`TARGET_ENV=production`.

```bash
PITR_TARGET_TIME='2026-11-26 14:30:00+00' \
WAL_ARCHIVE_DIR=/var/lib/gptdoc/wal-archive \
  sh deploy/restore-drill.sh
```

Choose a target after the newest base backup and at least one `archive_timeout`
behind now, so the WAL containing it has reached the archive. A target later
than the last archived WAL correctly times out instead of reporting a recovery
it did not reach.

What it does:

1. picks the newest `base-*.done` under `$WAL_ARCHIVE_DIR/base`;
2. extracts `base.tar.gz` and `pg_wal.tar.gz` into a `mktemp` directory;
3. writes `restore_command`, `recovery_target_time`, `recovery_target_action`
   and `recovery.signal` into **that scratch** `PGDATA` only;
4. starts `postgres:16` in a container with no published port, mounting the
   archive read-only at `/wal-archive`;
5. waits for `pg_is_in_recovery()` to become false (the target was reached and
   the cluster promoted);
6. `SELECT count(*) FROM public.patient_notes`;
7. `SELECT … FROM public.audit_logs ORDER BY created_at DESC, id DESC LIMIT 1`;
8. prints the achieved RPO (requested target minus the last replayed
   transaction, falling back to the latest audit row if promotion cleared the
   replay timestamp) and the RTO (drill wall time, excluding the archive
   download);
9. writes `${BACKUP_DRILL_MARKER:-${BACKUP_DIR:-./backups}/restore-drill.last}`,
   which `npm run backup:check` reads to warn when no drill has run in 30 days.

The two queries are the minimum evidence, not the whole check. In a real
exercise, choose a known note written at a known time, recover to just after it,
and read that note back. For a true disaster drill, point `WAL_ARCHIVE_DIR` at a
copy downloaded from the encrypted bucket: downloading the archive is an
operator step (`TODO(human)`), because this script deliberately holds no backup
account credentials.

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

`npm --prefix server run backup:check` (from a host with `server/node_modules`
and `DATABASE_ADMIN_URL` set) covers the point-in-time path as well: it
reads the live server's `archive_mode`, `archive_command`, `archive_timeout` and
`wal_level` from `pg_settings`, and `pg_stat_archiver` for a WAL segment archived
in the last hour or a failed attempt newer than the last success. It also
requires `WAL_ARCHIVE_RETENTION_DAYS` to be set and at least the base-backup
interval. `warn` lines (including a missing or stale drill marker) do not change
the exit code; `FAIL` lines do. The check is read-only and never touches the
archive volume.

The host timer that ships WAL is not in `scheduled_job_runs`, so `/cron/status`
does not know about it. Monitor its log and the object timestamps in the backup
bucket; a shipper that stops leaves the database archiving happily to a disk
that dies with the host.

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

`deploy/restore-drill.sh` is the point-in-time drill and a separate exercise: it
writes `restore-drill.last`, which `backup:check` reads. `/cron/status` still
tracks only the dump drill, because only that one records a job run (and only
that one may connect to the source database). Both are human-run; neither should
be automated onto a production host.

## Operator setup

Everything below is a secret or an account that cannot come from this
repository. Do it in this order; each step names exactly what goes where.

### 1. The age keypair — on a machine that is not the application host

```bash
age-keygen -pq=false -o gptdoc-backup-key.txt   # prints "Public key: age1..."
```

`-pq=false` matters: age-keygen 1.4 and later default to a post-quantum hybrid
recipient (`age1pq1...`) that needs `age-plugin-pq`, which the age in the server
image (1.1.1) does not have. The backup job refuses an `age1pq1...` recipient
with a message saying so rather than failing at encryption time.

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
# Optional: delete local dumps older than N days after a successful backup.
BACKUP_KEEP_DUMPS=
# Point-in-time recovery. Retention is enforced by deploy/wal-archive.sh; the
# marker is written by deploy/restore-drill.sh and read by backup:check.
WAL_ARCHIVE_RETENTION_DAYS=30
BACKUP_DRILL_MARKER=/var/backups/gptdoc/restore-drill.last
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

### 4. Continuous WAL archiving on the database host

Do this before the first production start with the production overlay. The
overlay requires `WAL_ARCHIVE_DIR`; without it `docker compose` refuses to
start rather than silently running without a recovery point.

1. Create the archive directory on a dedicated disk, owned by the postgres user
   in the image. It must be outside the repository.

   ```bash
   sudo install -d -o 999 -g 999 -m 700 /var/lib/gptdoc/wal-archive
   ```

   A directory owned by root is the most common cause of `archive_command`
   failures; the database fills `pg_wal` and eventually stops.

2. Set the host and shipper values in the Compose `.env`:

   ```env
   WAL_ARCHIVE_DIR=/var/lib/gptdoc/wal-archive
   WAL_ARCHIVE_RETENTION_DAYS=30
   WAL_BASE_BACKUP_INTERVAL_DAYS=7
   WAL_ARCHIVE_REPLICATION_URL=postgres://gptdoc_replication:<generated>@127.0.0.1:5432/gptdoc
   # Only if BACKUP_S3_DEST is unset; otherwise the existing S3 helper is used.
   WAL_ARCHIVE_REMOTE=
   ```

3. Create a replication role once, as the cluster superuser. The password is
   generated and stored with the other secrets; it never goes in this
   repository. `TODO(human)` on an existing cluster, because `deploy/initdb`
   only runs on a fresh volume.

   ```sql
   CREATE ROLE gptdoc_replication LOGIN REPLICATION PASSWORD '<generated>';
   GRANT CONNECT ON DATABASE gptdoc TO gptdoc_replication;
   ```

   `pg_basebackup` uses this role. Do not use the application or superuser role
   for the weekly base backup. The production overlay publishes Postgres on
   `127.0.0.1:5432` only, for this host-side connection; keep it off the public
   firewall.

   The host also needs `pg_basebackup`, `pg_archivecleanup`, `tar`, `age`, and
   either `node` with `server/node_modules` installed (for the existing S3
   helper) or `rclone` for `WAL_ARCHIVE_REMOTE`. Missing tools are hard failures,
   not silent skips.

4. Restart PostgreSQL and verify the live settings:

   ```bash
   docker compose -f docker-compose.yml -f compose.production.yml up -d postgres
   docker compose exec -T -u postgres postgres psql -U postgres -tAc \
     "SELECT name || '=' || setting FROM pg_settings \
      WHERE name IN ('archive_mode','archive_timeout','wal_level')"
   ```

   Expect `archive_mode=on`, `archive_timeout=300`, `wal_level=replica`.

5. Take and ship the first base backup by hand, so a broken destination is found
   now rather than a week later:

   ```bash
   cd /srv/gptdoc
   set -a; . ./.env; set +a
   sh deploy/wal-archive.sh
   ```

   It prints the base backup, the number of WAL files and base-backup files
   shipped, and the retention cutoff. It exits non-zero when no destination,
   no `age`, or no `pg_basebackup` is available; it does not fall back to a
   local-only copy.

6. Run it from a host timer every minute. Shipping is incremental, so the
   cadence costs little; retention runs on the same pass.

   ```cron
   * * * * * cd /srv/gptdoc && set -a && . ./.env && set +a && sh deploy/wal-archive.sh >> /var/log/gptdoc-wal.log 2>&1
   ```

7. Verify from a host that has the repository's `server/node_modules`. The
   check script is a `tsx` tool and `tsx` is a development dependency, so it is
   deliberately not in the API image:

   ```bash
   cd /srv/gptdoc
   set -a; . ./.env; set +a
   export DATABASE_ADMIN_URL="postgres://gptdoc_admin:${GPTDOC_ADMIN_PASSWORD}@127.0.0.1:5432/gptdoc"
   cd server
   npm ci          # once; installs the check's tsx and pg dependencies
   npm run backup:check -- --live
   ```

   URL-encode special characters in the admin password if it contains them. A
   `warn` about the drill marker is expected on the app host until the marker is
   copied there or `BACKUP_DRILL_MARKER` points at a mounted copy; it does not
   fail the check. A `FAIL` on `archive_mode`, `archive_command`,
   `archive_timeout`, WAL freshness or retention is not.

**Encryption and the off-account rule.** The local archive is plaintext, in the
same trust domain as the data directory. Every object the shipper uploads is
encrypted with `BACKUP_AGE_RECIPIENT` first; production refuses to ship
plaintext unless `BACKUP_ALLOW_PLAINTEXT=true` records a documented exception
(never where patients are seen). The destination is the existing
`BACKUP_S3_DEST` in the separate account, or `WAL_ARCHIVE_REMOTE` through
`rclone` when that is unset. If neither is configured the shipper exits non-zero.
A base backup or WAL segment uploaded unencrypted is a reportable breach of every
patient in the practice, not an inconvenience.

**Watch the shipper.** `archive_mode` succeeding only proves the segment reached
the local disk. `pg_stat_archiver.failed_count` is what `backup:check` reads;
the shipper's own failures are in `/var/log/gptdoc-wal.log` and in the absence of
new objects in the bucket. Alert on both. `TODO(human)` for the alert route.

### 5. The recovery host and the restore drills

On a machine that holds the age private key and **read-only** credentials to the
backup bucket (an IAM user in the backup account with `s3:GetObject` on the
prefix), run both drills monthly:

```bash
# Dump drill: proves the encrypted nightly dump still restores.
BACKUP_AGE_IDENTITY=/secure/off-host/age-key.txt \
DATABASE_ADMIN_URL=postgres://gptdoc_admin:...@db/gptdoc \
  server/scripts/restore-drill.sh /secure/download/gptdoc-....dump.age

# PITR drill: proves WAL replay reaches a declared timestamp.
PITR_TARGET_TIME='2026-11-26 14:30:00+00' \
WAL_ARCHIVE_DIR=/var/lib/gptdoc/wal-archive \
  sh deploy/restore-drill.sh
```

Until the first dump drill succeeds `/cron/status` reports `restore-drill`
overdue, which is correct. The PITR drill writes
`${BACKUP_DRILL_MARKER:-${BACKUP_DIR:-./backups}/restore-drill.last}`;
run `backup:check` on the host that holds the marker, or point
`BACKUP_DRILL_MARKER` at a mounted copy when the drill runs elsewhere.

## What is still missing

These need infrastructure or a decision, not code:

- **The operator setup above** — the age keypair, the second-account bucket,
  the retention periods `N`/`M`, the archive directory, the replication role,
  the host timer and the recovery host. Until then production backups fail
  visibly rather than writing plaintext or local-only dumps.
- **A downloader for a remote-only PITR drill.** `deploy/restore-drill.sh` reads
  the local archive. Proving the encrypted off-account copy restores requires
  downloading the base backup and its WAL first; that is a human step
  (`TODO(human)`) because the drill host deliberately has no write credentials
  and the repository has no object-list/download loop for WAL.
- **Alerting on the shipper.** A host timer is not in `/cron/status`. Until a
  monitor reads `/var/log/gptdoc-wal.log` or the bucket object timestamps, a
  shipper that stops is visible only to someone who looks.
- **The five-minute RPO decision itself.** WAL archiving makes five minutes
  possible; whether that is the record-keeping standard the practice must meet
  is still a clinical and legal decision, not a technical one.