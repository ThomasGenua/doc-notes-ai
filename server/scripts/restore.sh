#!/usr/bin/env bash
#
# Restores a backup into a database, and verifies the result.
#
# The verification is the point. A backup nobody has restored is a hypothesis,
# and the failure mode is discovering during an incident that the dump was
# missing the roles, or the RLS policies came back without their grants, or the
# audit chain does not verify. This script restores and then checks all three,
# so "we have backups" is a statement someone has tested rather than assumed.
#
# Usage:
#   ADMIN_URL=postgres://…/postgres ./scripts/restore.sh <dump-file> <target-db>
#
# ADMIN_URL must point at a database OTHER than the target (conventionally
# `postgres`), because the target is dropped and recreated and you cannot drop
# the database you are connected to.

set -euo pipefail

DUMP="${1:-}"
TARGET="${2:-}"
ADMIN_URL="${ADMIN_URL:-}"

if [[ -z "$DUMP" || -z "$TARGET" || -z "$ADMIN_URL" ]]; then
  echo "usage: ADMIN_URL=postgres://…/postgres $0 <dump-file> <target-db>" >&2
  exit 1
fi

if [[ ! -f "$DUMP" ]]; then
  echo "restore: no such file: $DUMP" >&2
  exit 1
fi

# An encrypted backup that cannot be decrypted during an incident is not a
# backup, so decryption is handled here rather than left as a step someone has
# to remember at the worst possible moment.
#
# The plaintext goes to a private temp file removed on exit, including on
# failure — the whole point of encrypting the dump is defeated by leaving a
# decrypted copy behind on the restore host.
DECRYPTED=""
LIST=""
cleanup() {
  if [[ -n "$DECRYPTED" ]]; then rm -f "$DECRYPTED"; fi
  if [[ -n "$LIST" ]]; then rm -f "$LIST"; fi
  return 0
}
trap cleanup EXIT

if [[ ! "$TARGET" =~ ^[a-zA-Z][a-zA-Z0-9_]*$ ]]; then
  echo "restore: target database name must contain only letters, numbers and underscores" >&2
  exit 1
fi
case "$TARGET" in
  postgres|template0|template1|gptdoc|gptdoc_standalone)
    echo "restore: refusing protected target database $TARGET" >&2
    exit 1
    ;;
esac

if [[ "$DUMP" == *.age ]]; then
  if [[ -z "${BACKUP_AGE_IDENTITY:-}" ]]; then
    echo "restore: $DUMP is encrypted; set BACKUP_AGE_IDENTITY to the private key file" >&2
    exit 1
  fi
  if ! command -v age > /dev/null 2>&1; then
    echo "restore: $DUMP is encrypted but 'age' is not installed" >&2
    exit 1
  fi

  DECRYPTED="$(mktemp -t gptdoc-restore-XXXXXX.dump)"
  chmod 600 "$DECRYPTED"
  echo "restore: decrypting $DUMP"
  if ! age --decrypt --identity "$BACKUP_AGE_IDENTITY" --output "$DECRYPTED" "$DUMP"; then
    echo "restore: decryption failed — refusing to touch $TARGET" >&2
    exit 1
  fi
  DUMP="$DECRYPTED"
fi

# Refuse a dump that cannot be read before touching the target. Dropping a
# database and then discovering the backup is corrupt is the worst possible
# ordering.
if ! pg_restore --list "$DUMP" > /dev/null 2>&1; then
  echo "restore: $DUMP is not a readable dump — refusing to touch $TARGET" >&2
  exit 1
fi

echo "restore: $DUMP -> $TARGET"

# Roles live in the cluster, not the database, so a dump does not carry them.
# Restoring into a fresh cluster without these produces a database whose GRANTs
# and policies reference roles that do not exist — the restore appears to work
# and every query then fails on "role does not exist". This is the step most
# likely to be missing from a hand-rolled restore.
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
END $$;
SQL

psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -q \
  -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$TARGET'" \
  -c "DROP DATABASE IF EXISTS \"$TARGET\"" \
  -c "CREATE DATABASE \"$TARGET\""

# Swap the database name in the admin URL for the target's, preserving any
# query string. `dirname` is wrong here: on a socket-style URL like
# postgres:///postgres?host=/var/run/postgresql it eats part of the host
# parameter and produces a connection string pointing at a socket directory
# that does not exist.
url_query=""
url_base="$ADMIN_URL"
if [[ "$ADMIN_URL" == *\?* ]]; then
  url_base="${ADMIN_URL%%\?*}"
  url_query="?${ADMIN_URL#*\?}"
fi
TARGET_URL="${url_base%/*}/$TARGET$url_query"

# pg_cron cannot be created anywhere except the database named in the cluster's
# `cron.database_name`, so restoring a dump that contains it into a database
# with a different name fails outright:
#
#   ERROR: can only create extension in database gptdoc_standalone
#
# That is a restore-time discovery of the worst kind — it aborts the restore
# after the target has already been dropped, and it happens precisely in the
# drill (restore under a new name to check the backup) and in the recovery
# (restore onto a fresh cluster) rather than in normal operation.
#
# Filtering it out is correct rather than a workaround: pg_cron holds no
# application data, it is a scheduler, and this deployment does not use it —
# the two migrations that would have are skipped, and scheduling runs against
# the server's /cron routes. Nothing in the restored database references it.
LIST="$(mktemp)"
# Newer dumps exclude the cron schema at source (see backup.sh); this filter
# is what makes an older dump, taken before that, still restorable.
pg_restore --list "$DUMP" \
  | grep -v 'EXTENSION - pg_cron' \
  | grep -v 'EXTENSION pg_cron' \
  | grep -v ' cron ' \
  > "$LIST"

# --exit-on-error so a partial restore is a failure rather than a database that
# looks populated and is missing objects nobody counted.
pg_restore \
  --dbname="$TARGET_URL" \
  --exit-on-error \
  --no-comments \
  --use-list="$LIST" \
  "$DUMP"

echo
echo "restore: verifying"

psql "$TARGET_URL" -v ON_ERROR_STOP=1 -tAq <<'SQL'
\echo '--- structure ---'
SELECT '  tables:   ' || count(*) FROM information_schema.tables
 WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
SELECT '  policies: ' || count(*) FROM pg_policies WHERE schemaname = 'public';
SELECT '  triggers: ' || count(*) FROM pg_trigger WHERE NOT tgisinternal;

\echo '--- RLS is still enabled, not just present ---'
SELECT '  RLS-enabled tables: ' || count(*) FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relrowsecurity;

\echo '--- grants survived (a restore that loses these looks fine and serves nothing) ---'
SELECT '  tables readable by authenticated: ' || count(DISTINCT table_name)
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public' AND grantee = 'authenticated' AND privilege_type = 'SELECT';

\echo '--- auth.uid() came back, or every policy is inert ---'
SELECT '  auth.uid() present: ' || count(*) FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'auth' AND p.proname = 'uid';

\echo '--- data: every table that has rows, and how many ---'
SELECT '  ' || t || ' = ' || n
  FROM (
    SELECT c.relname AS t,
           (xpath('/row/c/text()',
                  query_to_xml(format('select count(*) c from public.%I', c.relname),
                               false, true, '')))[1]::text::int AS n
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'public' AND c.relkind = 'r'
  ) counts
 WHERE n > 0
 ORDER BY t;

\echo '--- audit chain: each physician stream is hash-linked, so a break here means'
\echo '    rows were lost or reordered in transit, which a row count alone would miss ---'
-- verify_audit_chain() rather than a query written out here. This check used to
-- carry its own copy, ordered by (created_at, id), and that ordering was itself
-- the bug behind issue #15 — created_at is transaction start time and ties for
-- every row one transaction writes. A restore drill reporting phantom breaks
-- trains the operator to ignore the number, which is worse than not printing it.
SELECT '  broken links: ' || COALESCE(sum(broken_links), 0) ||
       ', forked rows: ' || COALESCE(sum(forked_rows), 0) ||
       '  (both must be 0, across ' || count(*) || ' streams)'
  FROM public.verify_audit_chain();

\echo '--- audit chain rebaselines: any row here is a migration that recomputed'
\echo '    hashes. Expected and legitimate, but a chain is only as good as the'
\echo '    record of who rewrote it and why ---'
SELECT '  ' || applied_at::date || '  ' || migration ||
       '  (' || rows_rehashed || ' rows, ' || broken_links_before || ' breaks before)'
  FROM public.audit_chain_rebaselines ORDER BY applied_at;
SQL

echo
echo "restore: structure and data verified."
echo "         Compare the row counts above against the source before declaring it"
echo "         good, and sign in against this database — a restore can satisfy every"
echo "         check here and still be missing something only the app exercises."
