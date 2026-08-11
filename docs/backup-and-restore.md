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

## What is still missing

- **No off-machine copy.** These scripts write a file; nothing ships it
  anywhere. A backup on the same host as the database does not survive the
  failure most likely to destroy the database.
- **No schedule.** Nothing runs `backup.sh` yet.
- **No stated RPO or RTO.** Both should be decided and written here, because
  "how much data may we lose" is a clinical and legal question, not a technical
  one.
- **No encryption at rest for the dump.** It contains every chart in plaintext.
  It must not be written anywhere the database itself would not be.
