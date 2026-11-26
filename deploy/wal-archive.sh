#!/bin/sh
# Ships PostgreSQL base backups and archived WAL to the encrypted, off-account
# destination, and prunes the local archive.
#
# Run this from a host timer against the database host's archive directory:
#
#   */1 * * * *  cd /srv/gptdoc && set -a && . ./.env && set +a && sh deploy/wal-archive.sh >> /var/log/gptdoc-wal.log 2>&1
#
# The local archive is written by PostgreSQL's archive_command
# (deploy/pg-archive-wal.sh) into WAL_ARCHIVE_DIR. This script:
#
#   1. takes a pg_basebackup at most every WAL_BASE_BACKUP_INTERVAL_DAYS (7 by
#      default), so a recovery always has a consistent starting point;
#   2. encrypts and uploads every WAL segment, timeline history file and base
#      backup that has not been shipped yet;
#   3. runs pg_archivecleanup, keeping the WAL needed by the oldest retained
#      base backup.
#
# The archive directory contains plaintext PHI, exactly as the data directory
# does. Every object that leaves the host is encrypted with BACKUP_AGE_RECIPIENT
# first, and production refuses to upload plaintext.
#
# No credentials or bucket names are stored here. Configuration comes from:
#
#   WAL_ARCHIVE_DIR                local archive directory (required)
#   WAL_ARCHIVE_REPLICATION_URL    pg_basebackup connection (required when a
#                                  base backup is due)
#   WAL_ARCHIVE_RETENTION_DAYS     local retention in days (required)
#   WAL_BASE_BACKUP_INTERVAL_DAYS  default 7
#   BACKUP_AGE_RECIPIENT           age public key (required in production)
#   BACKUP_ALLOW_PLAINTEXT         documented exception, dev only
#   BACKUP_S3_DEST                 existing backup destination; preferred
#   WAL_ARCHIVE_REMOTE             rclone remote used when BACKUP_S3_DEST is
#                                  unset; the script fails if neither is set
#
# POSIX sh, set -eu. There is no `pipefail` in POSIX sh; every pipeline whose
# failure matters is checked explicitly.

set -eu

say() { printf 'wal-archive: %s\n' "$*"; }
die() {
  printf 'wal-archive: FAILED — %s\n' "$*" >&2
  exit 1
}

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
UPLOADER="$SCRIPT_DIR/../server/scripts/s3-upload.mjs"

ARCHIVE_DIR=${WAL_ARCHIVE_DIR:-}
BASE_DIR=${WAL_BASE_BACKUP_DIR:-}
RETENTION_DAYS=${WAL_ARCHIVE_RETENTION_DAYS:-}
INTERVAL_DAYS=${WAL_BASE_BACKUP_INTERVAL_DAYS:-7}
REPLICATION_URL=${WAL_ARCHIVE_REPLICATION_URL:-}
REMOTE=${WAL_ARCHIVE_REMOTE:-}
RECIPIENT=${BACKUP_AGE_RECIPIENT:-}
S3_DEST=${BACKUP_S3_DEST:-}
NODE_ENV_VALUE=${NODE_ENV:-}

[ -n "$ARCHIVE_DIR" ] || die "WAL_ARCHIVE_DIR is required."
[ -d "$ARCHIVE_DIR" ] || die "WAL_ARCHIVE_DIR ($ARCHIVE_DIR) is not a directory."

# A one-minute timer can overlap a slow base backup or upload. flock is in
# util-linux and is present on the supported hosts; when it is missing the
# timer cadence must be long enough that runs cannot overlap.
if command -v flock > /dev/null 2>&1; then
  exec 9> "$ARCHIVE_DIR/.wal-archive.lock"
  if ! flock -n 9; then
    say "another wal-archive run holds the lock; exiting"
    exit 0
  fi
fi

[ -n "$BASE_DIR" ] || BASE_DIR="$ARCHIVE_DIR/base"
mkdir -p "$BASE_DIR"

case "$RETENTION_DAYS" in
  '' | *[!0-9]* | 0) die "WAL_ARCHIVE_RETENTION_DAYS must be a positive whole number of days." ;;
esac
case "$INTERVAL_DAYS" in
  '' | *[!0-9]* | 0) die "WAL_BASE_BACKUP_INTERVAL_DAYS must be a positive whole number of days." ;;
esac
[ "$RETENTION_DAYS" -ge "$INTERVAL_DAYS" ] || die \
  "WAL_ARCHIVE_RETENTION_DAYS ($RETENTION_DAYS) is shorter than WAL_BASE_BACKUP_INTERVAL_DAYS ($INTERVAL_DAYS): the only base backup would be pruned before its replacement exists."

case "$RECIPIENT" in
  AGE-SECRET-KEY-*)
    die "BACKUP_AGE_RECIPIENT holds an age PRIVATE key. Use the age1... public key and treat this one as exposed."
    ;;
esac

if [ -n "$RECIPIENT" ]; then
  command -v age > /dev/null 2>&1 || die "BACKUP_AGE_RECIPIENT is set but 'age' is not installed."
elif [ "$NODE_ENV_VALUE" = "production" ] && [ "${BACKUP_ALLOW_PLAINTEXT:-}" != "true" ]; then
  die "refusing to ship plaintext WAL in production. Set BACKUP_AGE_RECIPIENT, or BACKUP_ALLOW_PLAINTEXT=true as a documented exception."
else
  say "WARNING — BACKUP_AGE_RECIPIENT is unset; shipped WAL is PLAINTEXT PHI." >&2
fi

command -v pg_archivecleanup > /dev/null 2>&1 || die "pg_archivecleanup is required for retention."

if [ -n "$S3_DEST" ]; then
  command -v node > /dev/null 2>&1 || die "BACKUP_S3_DEST is set but 'node' is not installed."
  [ -f "$UPLOADER" ] || die "BACKUP_S3_DEST is set but $UPLOADER is missing."
elif [ -n "$REMOTE" ]; then
  command -v rclone > /dev/null 2>&1 || die "WAL_ARCHIVE_REMOTE is set but 'rclone' is not installed."
else
  die "no shipping destination: set BACKUP_S3_DEST (preferred) or WAL_ARCHIVE_REMOTE."
fi

WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/gptdoc-wal-ship.XXXXXX")
cleanup() { rm -rf "$WORK_DIR"; }
trap cleanup 0 1 2 15

SHIPPED_DIR="$ARCHIVE_DIR/.shipped"
mkdir -p "$SHIPPED_DIR"

ship_file() {
  file=$1
  prefix=$2
  name=$(basename "$file")
  encrypted="$WORK_DIR/$name.age"

  rm -f "$encrypted"
  if [ -n "$RECIPIENT" ]; then
    age --encrypt --recipient "$RECIPIENT" --output "$encrypted" "$file" \
      || die "age encryption failed for $name."
  else
    cp "$file" "$encrypted" || die "copy failed for $name."
  fi
  [ -s "$encrypted" ] || die "encrypted output for $name is empty."

  if [ -n "$S3_DEST" ]; then
    # s3-upload.mjs verifies size and SHA-256 with HeadObject, and object-lock
    # retention when BACKUP_REQUIRE_OBJECT_LOCK=true. The prefix determines
    # the key; the basename of the encrypted file is the object name.
    if ! node "$UPLOADER" "$encrypted" "${S3_DEST%/}/$prefix" > /dev/null; then
      die "upload failed for $name; the local archive still has it."
    fi
  else
    if ! rclone copyto "$encrypted" "${REMOTE%/}/$prefix/$name.age"; then
      die "rclone failed for $name; the local archive still has it."
    fi
  fi

  rm -f "$encrypted"
}

latest_base() {
  latest=""
  for donefile in "$BASE_DIR"/base-*.done; do
    [ -f "$donefile" ] || continue
    latest=${donefile%.done}
  done
  printf '%s' "$latest"
}

take_base_backup() {
  [ -n "$REPLICATION_URL" ] || die \
    "WAL_ARCHIVE_REPLICATION_URL is required to take a base backup. See docs/backup-and-restore.md for the REPLICATION role."
  command -v pg_basebackup > /dev/null 2>&1 || die "pg_basebackup is required to take a base backup."
  command -v tar > /dev/null 2>&1 || die "tar is required to read the base backup's start WAL."

  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  target="$BASE_DIR/base-$stamp"
  [ ! -e "$target" ] || die "$target already exists; refusing to overwrite a base backup."

  say "taking base backup $target"
  pg_basebackup \
    --pgdata="$target" \
    --format=tar \
    --gzip \
    --wal-method=stream \
    --checkpoint=fast \
    --no-password \
    --dbname="$REPLICATION_URL" \
    || die "pg_basebackup failed; no base backup marker was written."

  # The start WAL is read from the backup itself rather than from a separate
  # psql query, so the replication role needs no normal SQL session. It is the
  # cutoff pg_archivecleanup keeps.
  start_wal=$(tar -xOzf "$target/base.tar.gz" backup_label 2> /dev/null \
    | sed -n 's/^START WAL LOCATION:.*(file \([0-9A-F][0-9A-F]*\)).*$/\1/p' \
    | head -n 1)
  [ -n "$start_wal" ] || die "could not read the start WAL from $target/base.tar.gz."

  printf '%s\n' "$start_wal" > "$target.start-wal"
  : > "$target.done"
  say "base backup complete ($(du -sh "$target" 2> /dev/null | cut -f1))"
}

latest=$(latest_base)

if [ -z "$latest" ] || [ -n "$(find "$latest" -maxdepth 0 -mmin +$((INTERVAL_DAYS * 1440)) 2> /dev/null)" ]; then
  take_base_backup
  latest=$(latest_base)
fi

base_files=0
if [ -n "$latest" ]; then
  for f in "$latest"/*; do
    [ -f "$f" ] || continue
    marker="$SHIPPED_DIR/base-$(basename "$latest")-$(basename "$f")"
    [ -f "$marker" ] && continue
    ship_file "$f" "base/$(basename "$latest")"
    : > "$marker"
    base_files=$((base_files + 1))
  done
fi

wal_files=0
for f in "$ARCHIVE_DIR"/*; do
  [ -f "$f" ] || continue
  name=$(basename "$f")
  if ! printf '%s\n' "$name" | grep -Eq '^[0-9A-F]{24}$|^[0-9A-F]{8}\.history$'; then
    continue
  fi
  [ -f "$SHIPPED_DIR/$name" ] && continue
  ship_file "$f" "wal"
  : > "$SHIPPED_DIR/$name"
  wal_files=$((wal_files + 1))
done

# Retention. Base backups older than the retention period are removed first,
# then pg_archivecleanup keeps WAL from the oldest retained backup onwards.
# Nothing is removed when no completed base backup exists.
for d in "$BASE_DIR"/base-*; do
  [ -d "$d" ] || continue
  if [ -n "$(find "$d" -maxdepth 0 -mmin +$((RETENTION_DAYS * 1440)) 2> /dev/null)" ]; then
    say "pruning local base backup $(basename "$d")"
    rm -rf "$d" "$d.done" "$d.start-wal"
  fi
done

oldest=""
for donefile in "$BASE_DIR"/base-*.done; do
  [ -f "$donefile" ] || continue
  oldest=${donefile%.done}
  break
done

if [ -n "$oldest" ] && [ -f "$oldest.start-wal" ]; then
  cutoff=$(cat "$oldest.start-wal")
  if [ -z "$cutoff" ]; then
    say "oldest base backup has no start-WAL record; WAL retained without pruning"
  elif [ ! -f "$ARCHIVE_DIR/$cutoff" ]; then
    # The segment containing the base backup's start point has not reached the
    # archive yet. Pruning against a file that does not exist would either fail
    # or, worse, remove a segment the backup needs.
    say "cutoff $cutoff is not archived yet; WAL retained without pruning"
  else
    pg_archivecleanup "$ARCHIVE_DIR" "$cutoff" > /dev/null \
      || die "pg_archivecleanup failed for cutoff $cutoff."
    say "retained WAL from $cutoff (oldest base backup $(basename "$oldest"))"
  fi
else
  say "no completed base backup yet; WAL retained without pruning"
fi

say "shipped $wal_files WAL file(s) and $base_files base-backup file(s)"
say "ok"
