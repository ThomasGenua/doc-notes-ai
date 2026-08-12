# Backup and restore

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

Set `BACKUP_S3_DEST` and the script uploads with the `aws` CLI, then asks S3 to
list the object back — an upload that reported success and wrote nothing is the
failure this catches.

```bash
BACKUP_AGE_RECIPIENT=age1... \
BACKUP_S3_DEST=s3://gptdoc-backups/prod \
  ./scripts/backup.sh /var/backups/gptdoc
```

Use a bucket in `ca-central-1` with versioning and object-lock, in a different
account from the database host, so credential compromise on the host cannot
delete the history. Same failure rule as encryption: destination set and `aws`
missing exits non-zero with the local copy retained.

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

Nightly at 02:00, with the encounter-audio purge that
`supabase/migrations/20260811120000_schedule-cron-jobs.sql` could not schedule
because `pg_cron` and `pg_net` are Supabase-only:

```cron
# Nightly encrypted, off-machine backup.
0 2 * * *  cd /srv/gptdoc/server && BACKUP_AGE_RECIPIENT=age1... BACKUP_S3_DEST=s3://gptdoc-backups/prod ./scripts/backup.sh /var/backups/gptdoc >> /var/log/gptdoc-backup.log 2>&1

# Encounter-audio retention purge. Deletes recordings past each physician's
# configured retention period; physicians who have set none are skipped.
# Add ?dryRun=true first and read the count before letting it delete anything.
30 2 * * * curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" https://api.example/cron/purge-encounter-audio >> /var/log/gptdoc-purge.log 2>&1
```

`curl -f` matters: without it a 403 from a wrong `CRON_SECRET` exits zero and
the purge silently never runs, which is the failure this whole section exists
to avoid.

## What is still missing

- **Retention of the backups themselves.** Nothing expires old dumps. That is a
  decision with a stated period behind it, made by whoever carries the
  retention obligation — a bucket lifecycle rule is the right place, not this
  script.
- **A restore drill on a schedule.** The drill has been run by hand; nothing
  runs it periodically against a real backup, which is how a backup quietly
  stops being restorable.
- **Continuous archiving.** See the RPO note above.
