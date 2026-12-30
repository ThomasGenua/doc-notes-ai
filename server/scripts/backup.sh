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
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [[ -z "$DB_URL" ]]; then
  echo "backup: set DATABASE_ADMIN_URL (preferred) or DATABASE_URL" >&2
  exit 1
fi

STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# Record the outcome in scheduled_job_runs on the way out, whatever the way out
# is. Without this a backup that stops running is invisible: nothing anywhere
# knows it was ever supposed to happen, which is the state issue #16 describes.
# GET /cron/status reads these rows and reports the job overdue.
#
# Recorded through record_job_run() rather than an INSERT so this script does
# not carry the table's shape, and every failure path here is `exit 1` under
# `set -e`, so an EXIT trap is what catches them all — a call at the bottom of
# the script would only ever record successes.
record_run() {
  local code=$?
  # Whatever stopped this run, half a dump is never left behind. It is
  # unencrypted, and it is no use to anyone.
  if [[ -n "${WORK:-}" ]]; then rm -f -- "$WORK"; fi
  # The in-process scheduler records the run. Skip the ledger write so a
  # success is one row, not two.
  if [[ "${BACKUP_SKIP_RECORD:-}" == "1" ]]; then
    exit $code
  fi
  local outcome detail
  if [[ $code -eq 0 ]]; then outcome=success; else outcome=failure; fi
  detail=$(printf '{"file":"%s","size":"%s","objects":"%s","encrypted":%s,"off_machine":%s,"object_lock_required":%s}' \
    "${FILE:-}" "${SIZE:-}" "${OBJECTS:-}" \
    "$([[ -n "${BACKUP_AGE_RECIPIENT:-}" ]] && echo true || echo false)" \
    "$([[ -n "${BACKUP_S3_DEST:-}" ]] && echo true || echo false)" \
    "$([[ "${BACKUP_REQUIRE_OBJECT_LOCK:-}" == "true" ]] && echo true || echo false)")

  # Never allowed to change the outcome. A dump that succeeded and could not be
  # recorded is still a dump; failing here would turn a working backup into a
  # failed one, which is the wrong direction to be wrong in.
  if ! psql "$DB_URL" -v ON_ERROR_STOP=1 -tAqc \
      "SELECT public.record_job_run('backup', '$outcome', '$detail'::jsonb, NULL, '$STARTED_AT'::timestamptz)" \
      > /dev/null 2>&1; then
    echo "backup: WARNING — could not record this run in scheduled_job_runs." >&2
    echo "        The backup itself is unaffected, but /cron/status will report it overdue." >&2
  fi
  exit $code
}
trap record_run EXIT

OUT_DIR="${1:-./backups}"
mkdir -p "$OUT_DIR"

# A dump must not be able to become a commit.
#
# The default output directory is inside the repository, and twice a dump of
# the whole database was swept into version control by an ordinary `git add
# -A` — 1.6 MB of patients, patient_notes and audit_logs, in the history of
# every clone from then on. Both were synthetic development data. The one that
# is not will look exactly the same at the moment it happens, and by then it
# is unfixable without rewriting history.
#
# .gitignore now covers `backups/` and `*.dump`, which handles the default. A
# path given on the command line can still land somewhere tracked, so the
# check is on the file that is about to be written rather than on the
# directory it was configured with. Refused rather than warned: a warning
# scrolls past, and this is cheap to get right and expensive to get wrong.
if command -v git > /dev/null 2>&1 && git -C "$OUT_DIR" rev-parse --is-inside-work-tree > /dev/null 2>&1; then
  if ! git -C "$OUT_DIR" check-ignore -q "$OUT_DIR/probe.dump" 2>/dev/null; then
    echo "backup: refusing to write into $OUT_DIR" >&2
    echo "        It is inside a git working tree and dumps there are not ignored," >&2
    echo "        so this backup could be committed. Write outside the repository," >&2
    echo "        or add the directory to .gitignore." >&2
    exit 1
  fi
fi

# Refuse before dumping, so a misconfiguration never leaves PHI on disk.
# Mirrors backupConfigProblems() in src/cron/run-backup.ts for cron-driven runs.
if [[ "${BACKUP_AGE_RECIPIENT:-}" == AGE-SECRET-KEY-* ]]; then
  echo "backup: FAILED — BACKUP_AGE_RECIPIENT holds an age PRIVATE key." >&2
  echo "        Use the age1... public key; treat this private key as exposed." >&2
  exit 1
fi
if [[ "${BACKUP_AGE_RECIPIENT:-}" == age1pq1* ]]; then
  echo "backup: FAILED — BACKUP_AGE_RECIPIENT is a post-quantum age recipient (age1pq1...)." >&2
  echo "        The age in this image (1.1.1) cannot encrypt to it without age-plugin-pq." >&2
  echo "        Generate a classic X25519 key: age-keygen -pq=false -o backup-key.txt" >&2
  exit 1
fi
if [[ "${NODE_ENV:-}" == "production" && -z "${BACKUP_S3_DEST:-}" && "${BACKUP_ALLOW_LOCAL_ONLY:-}" != "true" ]]; then
  echo "backup: FAILED — refusing a local-only backup in production." >&2
  echo "backup: set BACKUP_S3_DEST or BACKUP_ALLOW_LOCAL_ONLY=true." >&2
  exit 1
fi

# Local dump retention is opt-in. Unset keeps every dump; a whole number of
# days removes local dumps older than that after each successful backup.
# Off-machine copies are governed by the bucket's object-lock retention.
if [[ -n "${BACKUP_KEEP_DUMPS:-}" && ! "${BACKUP_KEEP_DUMPS}" =~ ^[1-9][0-9]*$ ]]; then
  echo "backup: FAILED - BACKUP_KEEP_DUMPS must be a whole number of days (1 or more)." >&2
  exit 1
fi
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$OUT_DIR/gptdoc-$STAMP.dump"

# Written under this name until it has been read back. The prefix is what keeps
# restore-drill.sh, which takes the newest gptdoc-*.dump, from picking up a dump
# that is still being written or never finished; ending in .dump keeps it under
# the .gitignore rule checked above.
WORK="$OUT_DIR/partial-gptdoc-$STAMP.dump"
# Left by a run that was killed outright, where the EXIT trap could not run.
find "$OUT_DIR" -maxdepth 1 -type f -name 'partial-gptdoc-*.dump' -mmin +360 -delete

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
  --file="$WORK"

# A dump that cannot be listed is not a backup. This is cheap and catches a
# truncated or corrupt file now rather than during an incident.
if ! pg_restore --list "$WORK" > /dev/null 2>&1; then
  echo "backup: FAILED — $WORK is not a readable dump" >&2
  exit 1
fi
mv -- "$WORK" "$FILE"

OBJECTS="$(pg_restore --list "$FILE" | grep -c '^[0-9]' || true)"
SIZE="$(du -h "$FILE" | cut -f1)"
echo "backup: dump ok — $SIZE, $OBJECTS objects"

# --- Encryption ---------------------------------------------------------------
#
# The dump contains every chart in plaintext. Encrypting it is the difference
# between a lost backup drive being an inconvenience and being a reportable
# breach of every patient in the practice.
#
# age with a recipient public key, so the machine taking the backup cannot read
# its own backups. That is the property worth having: a host compromise then
# yields ciphertext, not charts. The private key belongs somewhere the backup
# host has no access to.
#
# Configured-but-unavailable is a hard failure, never a silent fallback to
# plaintext. A backup that quietly stops being encrypted is worse than one that
# stops being taken, because only the second is noticed.
if [[ -n "${BACKUP_AGE_RECIPIENT:-}" ]]; then
  if ! command -v age > /dev/null 2>&1; then
    echo "backup: FAILED — BACKUP_AGE_RECIPIENT is set but 'age' is not installed." >&2
    echo "backup: refusing to leave an unencrypted dump. Install age or unset the variable." >&2
    rm -f "$FILE"
    exit 1
  fi

  echo "backup: encrypting to $BACKUP_AGE_RECIPIENT"
  if ! age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$FILE.age" "$FILE"; then
    echo "backup: FAILED — encryption failed" >&2
    rm -f "$FILE" "$FILE.age"
    exit 1
  fi

  # The plaintext goes only once the ciphertext exists and is non-empty.
  if [[ ! -s "$FILE.age" ]]; then
    echo "backup: FAILED — encrypted output is empty" >&2
    rm -f "$FILE" "$FILE.age"
    exit 1
  fi
  rm -f "$FILE"
  FILE="$FILE.age"
  echo "backup: encrypted — $(du -h "$FILE" | cut -f1)"
else
  if [[ "${NODE_ENV:-}" == "production" && "${BACKUP_ALLOW_PLAINTEXT:-}" != "true" ]]; then
    echo "backup: FAILED — refusing plaintext PHI in production." >&2
    echo "backup: set BACKUP_AGE_RECIPIENT or BACKUP_ALLOW_PLAINTEXT=true." >&2
    rm -f "$FILE"
    exit 1
  fi
  echo "backup: WARNING — no BACKUP_AGE_RECIPIENT set; this dump is PLAINTEXT PHI." >&2
fi

# --- Off-machine copy ---------------------------------------------------------
#
# A backup on the same host as the database is not a backup. It survives a
# dropped table; it does not survive the loss of the machine, which is the case
# it exists for.
#
# Same rule as encryption: configured-but-unavailable fails loudly.
# A copy that could not be sent stays here, because until a later run succeeds it
# is the newest backup there is. The two newest are enough: one more for every
# retry is a full copy of the database each time, on the disk the database is on.
# Only copies that never left are removed; the marker file says which those are.
keep_on_host() {
  : > "$FILE.unshipped"
  # shellcheck disable=SC2012 # the names are this script's own
  ls -1t "$OUT_DIR"/gptdoc-*.unshipped | tail -n +3 | while IFS= read -r marker; do
    rm -f -- "${marker%.unshipped}" "$marker"
  done
}

if [[ -n "${BACKUP_S3_DEST:-}" ]]; then
  if ! command -v node > /dev/null 2>&1 || [[ ! -f "$SCRIPT_DIR/s3-upload.mjs" ]]; then
    keep_on_host
    echo "backup: FAILED — the S3 uploader is unavailable." >&2
    echo "backup: the local copy is at $FILE; it has NOT been shipped off-machine." >&2
    exit 1
  fi

  echo "backup: uploading under ${BACKUP_S3_DEST%/}/"
  if ! DEST="$(node "$SCRIPT_DIR/s3-upload.mjs" "$FILE" "$BACKUP_S3_DEST")"; then
    keep_on_host
    echo "backup: FAILED — upload failed. Local copy retained at $FILE." >&2
    exit 1
  fi

  # s3-upload verifies Content-Length with HeadObject and, when configured,
  # verifies that object-lock retention was actually applied.
  echo "backup: off-machine copy verified at $DEST"
else
  echo "backup: WARNING — no BACKUP_S3_DEST set; this backup exists only on this host." >&2
fi

# --- Local dump retention -----------------------------------------------------
# Opt-in: with BACKUP_KEEP_DUMPS set to N days, this removes local dumps whose
# mtime is older than N days, and only after the backup above succeeded. The
# dump just written is current and is never a candidate. The off-machine copy
# is left to the bucket's object-lock retention - choosing the legal period is
# not this script's decision.
if [[ -n "${BACKUP_KEEP_DUMPS:-}" ]]; then
  if ! find "$OUT_DIR" -maxdepth 1 -type f \( -name 'gptdoc-*.dump' -o -name 'gptdoc-*.dump.age' \) \
      -mmin "+$(( BACKUP_KEEP_DUMPS * 1440 ))" -print -delete; then
    echo "backup: WARNING - could not remove local dumps older than ${BACKUP_KEEP_DUMPS} days." >&2
  fi
fi

echo "backup: ok"
echo "$FILE"