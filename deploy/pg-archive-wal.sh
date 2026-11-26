#!/bin/sh
# PostgreSQL archive_command target.
#
# PostgreSQL calls this once per completed WAL segment, or every
# archive_timeout seconds when the database is quiet:
#
#   archive_command = '/bin/sh /opt/gptdoc/pg-archive-wal.sh %p %f'
#
# It copies the segment into the local archive volume and exits 0. PostgreSQL
# only recycles a WAL segment after archive_command returns success, so this
# script is the thing standing between a filled pg_wal directory and the
# archive the recovery point depends on.
#
# The copy is written under a temporary name and moved into place. `cp %p
# dir/%f` directly is the example in the PostgreSQL manual, but a cp that is
# interrupted leaves a short file with the final name, and PostgreSQL would
# then treat that corrupt segment as archived and never retry it.
#
# No credentials are read here. The only configuration is the archive
# directory; the off-account shipping happens separately in
# deploy/wal-archive.sh.

set -eu

if [ "$#" -ne 2 ]; then
  echo "pg-archive-wal: expected <source-path> <wal-name>" >&2
  exit 2
fi

src=$1
name=$2
dir=${WAL_ARCHIVE_DIR:-}

if [ -z "$dir" ]; then
  echo "pg-archive-wal: WAL_ARCHIVE_DIR is unset; cannot archive $name" >&2
  exit 1
fi

# The name is interpolated into a path. PostgreSQL passes a WAL segment
# (24 uppercase hex characters) or a timeline history file, and nothing else;
# refusing anything else keeps a malformed %f from writing outside the archive.
case "$name" in
  */* | . | ..)
    echo "pg-archive-wal: refusing unsafe WAL name: $name" >&2
    exit 1
    ;;
esac
if ! printf '%s\n' "$name" \
  | grep -Eq '^[0-9A-F]{24}$|^[0-9A-F]{8}\.history$'; then
  echo "pg-archive-wal: $name is not a WAL segment or timeline history file" >&2
  exit 1
fi

if [ ! -f "$src" ]; then
  echo "pg-archive-wal: source segment $src does not exist" >&2
  exit 1
fi

# Already archived by an earlier call. Returning success is correct and makes
# a retried archive_command idempotent.
if [ -f "$dir/$name" ]; then
  exit 0
fi

tmp="$dir/.$name.tmp"
trap 'rm -f "$tmp"' 0 1 2 15

if ! cp "$src" "$tmp"; then
  echo "pg-archive-wal: copy failed for $name" >&2
  exit 1
fi
if [ ! -s "$tmp" ]; then
  echo "pg-archive-wal: copied segment $name is empty" >&2
  exit 1
fi

mv "$tmp" "$dir/$name"
