#!/usr/bin/env bash
# Runs the CI jobs from .github/workflows/ci.yml on this machine, against any
# commit, for when hosted CI is switched off. See docs/ops/pre-merge-checks.md.
#
#   scripts/pre-merge-check.sh                 # the current HEAD
#   scripts/pre-merge-check.sh pr-231          # a fetched PR head (see the doc)
#   scripts/pre-merge-check.sh HEAD --no-e2e   # skip the browser job
#
# Needs: Node 22, a local PostgreSQL 16 reachable as a superuser through the
# usual PG* variables, poppler-utils and tesseract (CI's language packs), a
# Playwright Chromium, and S3-compatible storage on S3_ENDPOINT (default
# http://127.0.0.1:9000; started with deploy/object-storage.sh when Docker is
# available and nothing is listening). Every key below is the same throwaway
# test value ci.yml uses. Nothing here reaches a paid AI service: the browser
# job talks to e2e/stub-gateway.mjs.
set -uo pipefail

REF="${1:-HEAD}"
NO_E2E="${2:-}"
if [ "$REF" = "--no-e2e" ]; then REF=HEAD; NO_E2E=--no-e2e; fi
ROOT="$(git rev-parse --show-toplevel)"
SHA="$(git -C "$ROOT" rev-parse --verify "$REF^{commit}")" || { echo "unknown ref: $REF" >&2; exit 2; }
TAG="${SHA:0:8}"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/pre-merge-$TAG.XXXX")"
WT="$WORK/tree"
LOGS="$WORK/logs"; mkdir -p "$LOGS"
SUMMARY="$WORK/summary.txt"
DB="gptdoc_check_$TAG"; E2EDB="gptdoc_check_e2e_$TAG"
DB_PASSWORD="${CHECK_DB_PASSWORD:-ci}"
STARTED_STORAGE=""

cleanup() {
  psql -q -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "DROP DATABASE IF EXISTS $E2EDB" >/dev/null 2>&1
  [ -n "$STARTED_STORAGE" ] && bash "$WT/deploy/object-storage.sh" stop >/dev/null 2>&1
  git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1
}
trap cleanup EXIT

step() {
  local name=$1 dir=$2; shift 2
  local start=$SECONDS
  (cd "$dir" && "$@") > "$LOGS/$name.log" 2>&1
  local rc=$?
  printf '%-18s %-6s %4ss  %s\n' "$name" "$([ $rc -eq 0 ] && echo pass || echo FAIL)" "$((SECONDS - start))" "$*" | tee -a "$SUMMARY"
  return $rc
}

git -C "$ROOT" worktree add --detach "$WT" "$SHA" >/dev/null 2>&1 || { echo "could not check out $SHA" >&2; exit 2; }
echo "Checking $SHA in $WT (logs: $LOGS)" | tee "$SUMMARY"
step install-web "$WT" npm ci --no-audit --no-fund || exit 1
step install-api "$WT/server" npm ci --no-audit --no-fund || exit 1

# Frontend and API server jobs: no database, and the API job no environment.
(
  unset DATABASE_URL DATABASE_ADMIN_URL JWT_SIGNING_KEY TOTP_ENCRYPTION_KEY
  step lint "$WT" npx eslint .
  step lint-debt "$WT" node scripts/lint-debt.mjs
  step typecheck "$WT" npx tsc -p tsconfig.app.json --noEmit
  step test "$WT" npm test
  step build "$WT" npm run build
  step bundle-scope "$WT" npm run check:bundle-scope
  step api-typecheck "$WT/server" npm run typecheck
  step api-test "$WT/server" npm test
)

# Two login roles, as in CI: the API role is neither superuser nor BYPASSRLS,
# so the row-level policies actually apply to it. Created once, if missing.
psql -q -v ON_ERROR_STOP=1 -d postgres >/dev/null <<SQL || { echo "cannot reach PostgreSQL as a superuser" >&2; exit 2; }
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gptdoc_admin') THEN
    CREATE ROLE gptdoc_admin LOGIN PASSWORD '$DB_PASSWORD' BYPASSRLS CREATEDB CREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gptdoc_api') THEN
    CREATE ROLE gptdoc_api LOGIN PASSWORD '$DB_PASSWORD';
  END IF;
END \$\$;
SQL

fresh_db() {
  psql -q -d postgres -c "DROP DATABASE IF EXISTS $1" >/dev/null 2>&1
  createdb -O gptdoc_admin "$1"
  export DATABASE_URL="postgres://gptdoc_api:$DB_PASSWORD@${PGHOST:-localhost}:${PGPORT:-5432}/$1"
  export DATABASE_ADMIN_URL="postgres://gptdoc_admin:$DB_PASSWORD@${PGHOST:-localhost}:${PGPORT:-5432}/$1"
}
grant_roles() { psql -q -d "$1" -c "GRANT authenticated, service_role TO gptdoc_api; GRANT service_role TO gptdoc_admin;" >/dev/null 2>&1; }

export JWT_SIGNING_KEY=ci-signing-key-that-is-long-enough-to-pass-validation
export TOTP_ENCRYPTION_KEY=dGVzdC1vbmx5LXRvdHAta2V5LTMyLWJ5dGVzLXh4eHg=
export ENFORCE_DATABASE_RLS=true

# Database job: every migration on an empty database, then the gated tests.
fresh_db "$DB"
export CORS_ORIGINS=http://localhost:5173
if step migrate "$WT/server" npm run migrate; then
  grant_roles "$DB"
  step check-schema "$WT/server" npm run check:schema
  step check-types "$WT/server" npm run check:types
  step check-queries "$WT/server" npm run check:queries
  step db-test "$WT/server" npm test
fi

if [ "$NO_E2E" != "--no-e2e" ]; then
  export S3_ENDPOINT="${S3_ENDPOINT:-http://127.0.0.1:9000}" S3_BUCKET="${S3_BUCKET:-patient-documents}"
  export AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID:-minioadmin}" AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY:-minioadmin}" AWS_REGION=ca-central-1
  if ! curl -s -o /dev/null "$S3_ENDPOINT"; then
    bash "$WT/deploy/object-storage.sh" start > "$LOGS/object-storage.log" 2>&1 && STARTED_STORAGE=1 \
      || echo "object storage is not reachable on $S3_ENDPOINT; document tests will fail" | tee -a "$SUMMARY"
  fi
  export CORS_ORIGINS=http://localhost:4173 SCHEDULER_DISABLED=true CI=true
  export RATE_LIMIT_MAX_PER_MINUTE=5000 REFRESH_REQUESTS_PER_MINUTE=5000
  export AI_GATEWAY_URL=http://127.0.0.1:8788/v1/chat/completions AI_GATEWAY_API_KEY=stub-key-not-used-by-the-stub-gateway
  fresh_db "$E2EDB"
  if step e2e-migrate "$WT/server" npm run migrate; then
    grant_roles "$E2EDB"
    step e2e-seed "$WT/server" npx tsx scripts/seed-e2e.ts \
      && step e2e-build "$WT" npm run build \
      && step e2e-shipped "$WT" npx playwright test --grep-invert @full-surface
    step e2e-build-full "$WT" npm run build:full-surface \
      && step e2e-reseed "$WT/server" npx tsx scripts/seed-e2e.ts \
      && AI_CLINICAL_FUNCTIONS_ENABLED=true step e2e-full "$WT" npx playwright test --grep @full-surface
    [ -d "$WT/test-results" ] && cp -r "$WT/test-results" "$LOGS/" 2>/dev/null
  fi
fi

echo
if grep -q " FAIL " "$SUMMARY"; then
  echo "NOT READY: $(grep -c ' FAIL ' "$SUMMARY") step(s) failed. Logs: $LOGS"
  exit 1
fi
echo "All steps passed for $SHA. Summary: $SUMMARY"
