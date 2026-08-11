#!/usr/bin/env bash
#
# Takes a restorable backup of the application database.
#
# There was no backup of any kind before this, and no restore anyone had ever
# run. For a system holding the only copy of a clinic's charts that is the
# single largest risk in the deployment — larger than any of the application
# bugs this branch fixed, because every one of those is recoverable and this is
# not.
#
# Usage:
#   DATABASE_ADMIN_URL=postgres://… ./scripts/backup.sh [output-dir]
#
# Output is a single custom-format dump. Custom format rather than plain SQL
# deliberately: it is compressed, it can be restored selectively, and
# pg_restore can list its contents so a backup can be inspected without
# replaying it.

set -euo pipefail

DB_URL="${DATABASE_ADMIN_URL:-${DATABASE_URL:-}}"
if [[ -z "$DB_URL" ]]; then
  echo "backup: set DATABASE_ADMIN_URL (preferred) or DATABASE_URL" >&2
  exit 1
fi

OUT_DIR="${1:-./backups}"
mkdir -p "$OUT_DIR"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$OUT_DIR/gptdoc-$STAMP.dump"

echo "backup: dumping to $FILE"

# --no-owner and --no-privileges are deliberately NOT used. Ownership and the
# GRANTs to authenticated/service_role are part of the security model here: a
# restore that silently drops them produces a database where either nothing can
# read anything, or — worse — the grants come back wider than they were. The
# restore script recreates the roles first so these can be applied.
#
# --serializable-deferrable gives a dump that is consistent as of a single point
# in time without blocking writers, which matters because the audit_logs hash
# chain is only verifiable if the rows in it are a coherent snapshot.
# --exclude-schema=cron: pg_cron's own bookkeeping (cron.job,
# cron.job_run_details) is cluster scheduling state, not application data, and
# including it makes the dump unrestorable anywhere except a database with the
# same name — pg_cron refuses to be created outside the cluster's configured
# cron.database_name. That turns both the restore drill and the actual recovery
# onto a fresh cluster into a hard failure, after the target has already been
# dropped. Found by running the drill.
pg_dump \
  --dbname="$DB_URL" \
  --format=custom \
  --compress=9 \
  --serializable-deferrable \
  --exclude-schema=cron \
  --file="$FILE"

# A dump that cannot be listed is not a backup. This is cheap and catches a
# truncated or corrupt file now rather than during an incident.
if ! pg_restore --list "$FILE" > /dev/null 2>&1; then
  echo "backup: FAILED — $FILE is not a readable dump" >&2
  rm -f "$FILE"
  exit 1
fi

OBJECTS="$(pg_restore --list "$FILE" | grep -c '^[0-9]' || true)"
SIZE="$(du -h "$FILE" | cut -f1)"

echo "backup: ok — $SIZE, $OBJECTS objects"
echo "$FILE"

# Retention is deliberately not handled here. Deleting old backups is the kind
# of thing that should be a decision with a stated period behind it, made by
# whoever carries the retention obligation, not a default this script invented
# — the same reasoning the encounter-audio retention migration used. Point a
# scheduler at this script and expire the output somewhere with a policy.
