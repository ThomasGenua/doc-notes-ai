#!/usr/bin/env bash
# Restore one backup into a disposable database, verify critical tables are
# readable, drop the disposable database, and record the drill.
#
# The target name is generated and restore.sh itself refuses production names.
# Run this on the recovery host that holds BACKUP_AGE_IDENTITY, not on the
# production app host where the private key deliberately does not exist.
set -euo pipefail

DUMP="${1:-}"
SOURCE_URL="${DATABASE_ADMIN_URL:-${DATABASE_URL:-}}"
if [[ -z "$SOURCE_URL" ]]; then
  echo "restore-drill: DATABASE_ADMIN_URL (or DATABASE_URL) is required" >&2
  exit 1
fi

if [[ -z "$DUMP" ]]; then
  BACKUP_DIR="${BACKUP_DIR:-./backups}"
  DUMP="$(find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'gptdoc-*.dump' -o -name 'gptdoc-*.dump.age' \) -printf '%T@ %p\n' \
    | sort -nr | awk 'NR == 1 { sub(/^[^ ]+ /, ""); print }')"
fi
if [[ -z "$DUMP" || ! -f "$DUMP" ]]; then
  echo "restore-drill: pass a dump file or put one in BACKUP_DIR" >&2
  exit 1
fi
if [[ ! "$(basename "$DUMP")" =~ ^gptdoc-[A-Za-z0-9T.-]+$ ]]; then
  echo "restore-drill: backup filename is not a generated gptdoc dump name" >&2
  exit 1
fi

url_query=""
url_base="$SOURCE_URL"
if [[ "$SOURCE_URL" == *\?* ]]; then
  url_base="${SOURCE_URL%%\?*}"
  url_query="?${SOURCE_URL#*\?}"
fi
ADMIN_URL="${RESTORE_DRILL_ADMIN_URL:-${url_base%/*}/postgres$url_query}"
TARGET="gptdoc_restore_drill_$(date -u +%Y%m%d%H%M%S)"
TARGET_URL="${url_base%/*}/$TARGET$url_query"
STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
SUCCESS=0

cleanup() {
  local code=$?
  psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -q \
    -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$TARGET'" \
    -c "DROP DATABASE IF EXISTS \"$TARGET\"" >/dev/null 2>&1 || true
  local outcome=failure
  [[ "$SUCCESS" == "1" ]] && outcome=success
  psql "$SOURCE_URL" -v ON_ERROR_STOP=1 -tAqc \
    "SELECT public.record_job_run(
       'restore-drill',
       '$outcome',
       jsonb_build_object('backup', '$(basename "$DUMP")', 'target', '$TARGET'),
       NULL,
       '$STARTED_AT'::timestamptz
     )" >/dev/null 2>&1 || \
    echo "restore-drill: WARNING — could not record the drill outcome" >&2
  exit "$code"
}
trap cleanup EXIT

critical_rows() {
  local url=$1
  psql "$url" -v ON_ERROR_STOP=1 -tAq <<'SQL'
SELECT table_name || '|' ||
       (xpath('/row/c/text()', query_to_xml(
          format('SELECT count(*) AS c FROM public.%I', table_name),
          false, true, ''
       )))[1]::text
  FROM unnest(ARRAY[
    'users', 'patients', 'patient_notes', 'appointments', 'vitals', 'audit_logs'
  ]) AS table_name
 ORDER BY table_name;
SQL
}

echo "restore-drill: restoring $(basename "$DUMP") into disposable $TARGET"
ADMIN_URL="$ADMIN_URL" "$(dirname "$0")/restore.sh" "$DUMP" "$TARGET"

# Comparing an older backup to the live source would be a false failure as soon
# as the clinic wrote another row. The restore's own counts are printed as the
# evidence; restore.sh already verifies every table, RLS and the audit chain.
counts="$(critical_rows "$TARGET_URL")"
if [[ "$(printf '%s\n' "$counts" | grep -c '|')" -ne 6 ]]; then
  echo "restore-drill: FAILED — one or more critical tables are missing" >&2
  exit 1
fi
echo "$counts"

SUCCESS=1
echo "restore-drill: success — structure, RLS, audit chain and critical tables verified"
