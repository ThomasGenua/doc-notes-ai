#!/bin/sh
# Point-in-time recovery drill.
#
# Starts a disposable PostgreSQL container, restores the newest base backup
# from the local WAL archive, replays WAL to a caller-supplied timestamp,
# runs two sanity queries, prints the achieved RPO and RTO, and records the
# drill in a marker file that `npm run backup:check` reads.
#
# This never talks to the production database and never reads its connection
# string. It refuses to run when TARGET_ENV=production. The only inputs are the
# archive directory, a scratch container name and a timestamp.
#
# Usage:
#
#   PITR_TARGET_TIME='2026-11-26 14:30:00+00' \
#   WAL_ARCHIVE_DIR=/srv/gptdoc/wal-archive \
#     sh deploy/restore-drill.sh
#
# PITR_TARGET_TIME must include a date and a timezone (Z or ±hh:mm). Choose a
# point after the base backup and at least one archive_timeout behind now, so
# the WAL containing it has reached the archive. Otherwise recovery replays
# what exists, never reaches the target, and the drill correctly times out.
#
# Optional:
#   WAL_BASE_BACKUP_DIR        default $WAL_ARCHIVE_DIR/base
#   PITR_DRILL_DATABASE        default gptdoc
#   DRILL_IMAGE                default postgres:16 (must match the source major)
#   DRILL_CONTAINER            default gptdoc-pitr-drill-<pid>
#   DRILL_TIMEOUT_SECONDS      default 600
#   BACKUP_DRILL_MARKER        default ${BACKUP_DIR:-./backups}/restore-drill.last
#
# The archive is plaintext, exactly as the data directory is. A disaster drill
# should point WAL_ARCHIVE_DIR at a copy downloaded from the encrypted,
# off-account bucket; that download is an operator step (TODO(human)), not
# something this script can do without the backup account credentials.

set -eu

say() { printf 'restore-drill: %s\n' "$*"; }
die() {
  printf 'restore-drill: FAILED — %s\n' "$*" >&2
  exit 1
}

if [ "${TARGET_ENV:-}" = "production" ]; then
  die "refusing to run with TARGET_ENV=production. This starts a scratch cluster and must never be pointed at production."
fi

TARGET_TIME=${PITR_TARGET_TIME:-}
[ -n "$TARGET_TIME" ] || die "set PITR_TARGET_TIME to an ISO timestamp with a timezone, for example '2026-11-26 14:30:00+00'."
if ! printf '%s\n' "$TARGET_TIME" \
  | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}(:?[0-9]{2})?)$'; then
  die "PITR_TARGET_TIME must look like 'YYYY-MM-DD HH:MM:SS+00' (a timezone is required)."
fi

ARCHIVE_DIR=${WAL_ARCHIVE_DIR:-}
[ -n "$ARCHIVE_DIR" ] || die "WAL_ARCHIVE_DIR is required."
[ -d "$ARCHIVE_DIR" ] || die "WAL_ARCHIVE_DIR ($ARCHIVE_DIR) is not a directory."
BASE_DIR=${WAL_BASE_BACKUP_DIR:-$ARCHIVE_DIR/base}
[ -d "$BASE_DIR" ] || die "no base backup directory at $BASE_DIR."

DATABASE=${PITR_DRILL_DATABASE:-gptdoc}
if ! printf '%s\n' "$DATABASE" | grep -Eq '^[A-Za-z][A-Za-z0-9_]*$'; then
  die "PITR_DRILL_DATABASE must be a plain database name."
fi

IMAGE=${DRILL_IMAGE:-postgres:16}
CONTAINER=${DRILL_CONTAINER:-gptdoc-pitr-drill-$$}
TIMEOUT=${DRILL_TIMEOUT_SECONDS:-600}
case "$TIMEOUT" in
  '' | *[!0-9]* | 0) die "DRILL_TIMEOUT_SECONDS must be a positive whole number of seconds." ;;
esac
MARKER=${BACKUP_DRILL_MARKER:-${BACKUP_DIR:-./backups}/restore-drill.last}

command -v docker > /dev/null 2>&1 || die "docker is required; install it or run this on the recovery host."
docker image inspect "$IMAGE" > /dev/null 2>&1 \
  || die "image $IMAGE is not present locally; pull it deliberately first (docker pull $IMAGE)."

latest=""
for donefile in "$BASE_DIR"/base-*.done; do
  [ -f "$donefile" ] || continue
  latest=${donefile%.done}
done
[ -n "$latest" ] || die "no completed base backup (base-*.done) in $BASE_DIR. Run deploy/wal-archive.sh first."
[ -f "$latest/base.tar.gz" ] || die "$latest/base.tar.gz is missing."
[ -f "$latest/pg_wal.tar.gz" ] || die "$latest/pg_wal.tar.gz is missing; the backup has no starting WAL."

STARTED=$(date +%s)
DRILL_ROOT=$(mktemp -d "${TMPDIR:-/tmp}/gptdoc-pitr-drill.XXXXXX")
PGDATA="$DRILL_ROOT/pgdata"

cleanup() {
  docker rm -f "$CONTAINER" > /dev/null 2>&1 || true
  rm -rf "$DRILL_ROOT"
}
trap cleanup 0 1 2 15

say "base backup $(basename "$latest")"
say "recovery target $TARGET_TIME"
mkdir -p "$PGDATA/pg_wal"

say "extracting base backup"
tar -xzf "$latest/base.tar.gz" -C "$PGDATA" || die "could not extract base.tar.gz."
tar -xzf "$latest/pg_wal.tar.gz" -C "$PGDATA/pg_wal" || die "could not extract pg_wal.tar.gz."
[ -f "$PGDATA/PG_VERSION" ] || die "the extracted base backup has no PG_VERSION."

# restore_command is enabled only in this scratch cluster. It was deliberately
# left out of the running server's configuration.
cat >> "$PGDATA/postgresql.auto.conf" <<EOF
restore_command = 'cp /wal-archive/%f %p'
recovery_target_time = '$TARGET_TIME'
recovery_target_action = 'promote'
recovery_target_inclusive = on
archive_mode = off
EOF
: > "$PGDATA/recovery.signal"

# The production cluster's pg_hba.conf may require a password on the local
# socket. This copy has no published port and exists only for the drill, so a
# trust line at the top is safe and keeps the sanity queries independent of the
# source cluster's authentication policy.
if [ -f "$PGDATA/pg_hba.conf" ]; then
  { printf 'local all all trust\n'; cat "$PGDATA/pg_hba.conf"; } > "$PGDATA/pg_hba.conf.drill"
  mv "$PGDATA/pg_hba.conf.drill" "$PGDATA/pg_hba.conf"
fi

say "starting $IMAGE as $CONTAINER"
docker run -d \
  --name "$CONTAINER" \
  --label gptdoc.pitr-drill=1 \
  -e POSTGRES_HOST_AUTH_METHOD=trust \
  -v "$PGDATA:/var/lib/postgresql/data" \
  -v "$ARCHIVE_DIR:/wal-archive:ro" \
  "$IMAGE" postgres -c port=5432 > /dev/null \
  || die "could not start the scratch postgres container."

ready=0
deadline=$((STARTED + TIMEOUT))
while [ "$(date +%s)" -lt "$deadline" ]; do
  if ! docker inspect -f '{{.State.Running}}' "$CONTAINER" 2> /dev/null | grep -q true; then
    docker logs --tail 60 "$CONTAINER" >&2 || true
    die "the scratch postgres exited before recovery completed."
  fi
  state=$(docker exec -u postgres "$CONTAINER" \
    psql -U postgres -d postgres -tAc "SELECT pg_is_in_recovery()" 2> /dev/null || true)
  if [ "$state" = "f" ]; then
    ready=1
    break
  fi
  sleep 2
done
if [ "$ready" -ne 1 ]; then
  docker logs --tail 80 "$CONTAINER" >&2 || true
  die "recovery did not promote within ${TIMEOUT}s. The target may be later than the last archived WAL."
fi

say "recovery promoted; running sanity queries"
notes=$(docker exec -i -u postgres "$CONTAINER" \
  psql -U postgres -d "$DATABASE" -tA <<'SQL'
SELECT count(*) FROM public.patient_notes;
SQL
) || die "row-count query failed; public.patient_notes may be missing."

case "$notes" in
  '' | *[!0-9]*) die "patient_notes row count was not a number: '$notes'." ;;
esac

audit=$(docker exec -i -u postgres "$CONTAINER" \
  psql -U postgres -d "$DATABASE" -tA <<'SQL'
SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
       || '|' || action || '|' || table_name
FROM public.audit_logs
ORDER BY created_at DESC, id DESC
LIMIT 1;
SQL
) || die "audit query failed; public.audit_logs may be missing."
[ -n "$audit" ] || die "audit_logs has no rows after recovery; the backup is empty or the wrong database."

# pg_last_xact_replay_timestamp() is the precise replay point; the latest
# audit row is the fallback if the server has already cleared it on promotion.
# Both are read from the scratch cluster, never from production.
rpo=$(docker exec -i -u postgres "$CONTAINER" \
  psql -U postgres -d "$DATABASE" -tA <<SQL
SELECT COALESCE(
  GREATEST(0, floor(extract(epoch FROM
    (timestamptz '$TARGET_TIME' -
     COALESCE(pg_last_xact_replay_timestamp(),
              (SELECT max(created_at) FROM public.audit_logs)))))::bigint),
  -1);
SQL
) || die "could not read the last replayed transaction time."

FINISHED=$(date +%s)
rto=$((FINISHED - STARTED))

say "patient_notes rows: $notes"
say "latest audit row: $audit"
if [ "$rpo" = "-1" ]; then
  say "achieved RPO: not measurable (no transaction was replayed)"
else
  say "achieved RPO: ${rpo}s between the last replayed transaction and the requested target"
fi
say "RTO: ${rto}s (drill wall time; excludes downloading the archive)"

mkdir -p "$(dirname "$MARKER")" 2> /dev/null || true
if printf '%s base=%s target=%s rpo_seconds=%s rto_seconds=%s\n' \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(basename "$latest")" "$TARGET_TIME" "$rpo" "$rto" > "$MARKER" 2> /dev/null; then
  say "drill marker: $MARKER"
else
  say "WARNING — could not write the drill marker at $MARKER"
fi

say "success"
