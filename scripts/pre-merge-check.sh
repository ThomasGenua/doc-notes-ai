#!/usr/bin/env bash
# Local software evidence, not production or clinical approval.
# See docs/ops/pre-merge-checks.md for disposable-service prerequisites.
set -uo pipefail
umask 077

REF=HEAD
NO_E2E=0
OUTPUT=""
REF_SET=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-e2e) NO_E2E=1; shift ;;
    --output)
      [[ $# -ge 2 && -n "$2" ]] || { echo "--output needs a new directory" >&2; exit 2; }
      OUTPUT=$2; shift 2 ;;
    -*)
      echo "usage: pre-merge-check.sh [commit] [--no-e2e] [--output new-directory]" >&2; exit 2 ;;
    *)
      [[ "$REF_SET" == 0 ]] || { echo "Only one candidate is allowed" >&2; exit 2; }
      REF=$1; REF_SET=1; shift ;;
  esac
done

ROOT="$(git rev-parse --show-toplevel)" || exit 2
SHA="$(git -C "$ROOT" rev-parse --verify --end-of-options "$REF^{commit}")" || exit 2
RUN_ID="$(node -e "process.stdout.write(require('node:crypto').randomBytes(8).toString('hex'))")" || exit 2
if [[ -n "$OUTPUT" ]]; then
  # Refuse existing paths; never reuse somebody else's evidence or scratch tree.
  mkdir "$OUTPUT" || { echo "Output must be a new directory" >&2; exit 2; }
  WORK="$(cd "$OUTPUT" && pwd)"
else
  WORK="$(mktemp -d "${TMPDIR:-/tmp}/gptdoc-check-${SHA:0:8}.XXXXXX")" || exit 2
fi
WT="$WORK/tree"
LOGS="$WORK/logs"
mkdir "$LOGS" || exit 2
EVIDENCE="$WORK/local-checks.json"
SUMMARY="$WORK/summary.txt"
HELPER="$ROOT/scripts/pre-merge-evidence.mjs"
STORAGE_HELPER="$ROOT/scripts/pre-merge-storage.mjs"
ARTIFACT_HELPER="$ROOT/scripts/preserve-browser-artifacts.mjs"
mkdir "$WORK/artifacts" || exit 2
WT_CREATED=0; ADMIN_CREATED=0; API_CREATED=0; DB_CREATED=0; E2EDB_CREATED=0; STORAGE_CREATED=0
DB="gptdoc_check_$RUN_ID"; E2EDB="gptdoc_e2e_$RUN_ID"
ADMIN_ROLE="gptdoc_admin_$RUN_ID"; API_ROLE="gptdoc_api_$RUN_ID"
BUCKET="gptdoc-check-$RUN_ID"
PASSWORD="$(node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))")" || exit 2
CHILD=""
BASE_ENV=("PATH=$PATH")
for name in HOME TMPDIR TMP TEMP SYSTEMROOT SystemRoot WINDIR COMSPEC PATHEXT APPDATA LOCALAPPDATA USERPROFILE USER LOGNAME; do
  [[ -v "$name" ]] && BASE_ENV+=("$name=${!name}")
done
# Installing needs this machine's own network settings. Behind a proxy that
# inspects TLS (a cloud sandbox, a clinic or corporate network) npm has to trust
# the proxy's certificate, so without them every package not already in npm's
# cache fails to download. Only the two installs receive them; every other step
# still runs with the bare environment above.
INSTALL_ENV=()
for name in NODE_EXTRA_CA_CERTS SSL_CERT_FILE HTTPS_PROXY https_proxy HTTP_PROXY http_proxy NO_PROXY no_proxy \
  npm_config_cafile NPM_CONFIG_CAFILE npm_config_https_proxy NPM_CONFIG_HTTPS_PROXY npm_config_proxy NPM_CONFIG_PROXY \
  npm_config_noproxy NPM_CONFIG_NOPROXY npm_config_registry NPM_CONFIG_REGISTRY npm_config_userconfig NPM_CONFIG_USERCONFIG; do
  [[ -v "$name" ]] && INSTALL_ENV+=("$name=${!name}")
done
TEST_ENV=()

record() { node "$HELPER" "$EVIDENCE" "$@" || { echo "Evidence write failed" >&2; exit 2; }; }
record init "$SHA" "$RUN_ID"
printf 'Checking %s. Evidence: %s\n' "$SHA" "$EVIDENCE" | tee "$SUMMARY"

admin_psql() {
  env -i "${BASE_ENV[@]}" PGHOST="$PGHOST" PGPORT="${PGPORT:-5432}" PGUSER="${PGUSER:-postgres}" \
    PGPASSWORD="${PGPASSWORD:-}" PGCONNECT_TIMEOUT=5 psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"
}
storage() {
  env -i "${BASE_ENV[@]}" CHECK_STORAGE_ENDPOINT="${CHECK_STORAGE_ENDPOINT:-}" \
    CHECK_STORAGE_ACCESS_KEY="${CHECK_STORAGE_ACCESS_KEY:-}" CHECK_STORAGE_SECRET_KEY="${CHECK_STORAGE_SECRET_KEY:-}" \
    node "$STORAGE_HELPER" "$1" "$WT" "$BUCKET"
}
cleanup() {
  local original=$? failed=0
  trap - EXIT INT TERM
  if [[ -n "$CHILD" ]]; then
    # Each check has its own process group; never signal a shared server.
    kill -TERM -- "-$CHILD" 2>/dev/null || true
    wait "$CHILD" 2>/dev/null || true
  fi
  record start cleanup
  {
    if [[ "$STORAGE_CREATED" == 1 ]]; then storage remove || failed=1; fi
    if [[ "$E2EDB_CREATED" == 1 ]]; then admin_psql -c "DROP DATABASE \"$E2EDB\"" || failed=1; fi
    if [[ "$DB_CREATED" == 1 ]]; then admin_psql -c "DROP DATABASE \"$DB\"" || failed=1; fi
    if [[ "$API_CREATED" == 1 ]]; then admin_psql -c "DROP ROLE \"$API_ROLE\"" || failed=1; fi
    if [[ "$ADMIN_CREATED" == 1 ]]; then admin_psql -c "DROP ROLE \"$ADMIN_ROLE\"" || failed=1; fi
    if [[ "$WT_CREATED" == 1 ]]; then
      # Traces/screenshots must outlive cleanup, even after an interrupted step.
      # If preservation fails, keep this exact disposable checkout for diagnosis.
      if node "$ARTIFACT_HELPER" "$WT" "$WORK/artifacts/final"; then
        git -C "$ROOT" worktree remove --force "$WT" || failed=1
      else
        echo "Retained browser evidence worktree: $WT"; failed=1
      fi
    fi
  } > "$LOGS/cleanup.log" 2>&1
  record finish cleanup "$failed"
  record complete
  node "$HELPER" "$EVIDENCE" summary | tee -a "$SUMMARY"
  if [[ "$original" != 0 ]]; then exit "$original"; fi
  node -e "const r=require(process.argv[1]);process.exit(r.outcome==='passed'?0:1)" "$EVIDENCE"
  exit $?
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

step() {
  local name=$1 dir=$2 rc; shift 2
  record start "$name"
  # setsid is a prerequisite: interruption must terminate this check's children,
  # not leave a test API writing while its database is being cleaned up.
  (cd "$dir" && exec setsid timeout --signal=TERM --kill-after=10s 1800s env -i "${BASE_ENV[@]}" "${TEST_ENV[@]}" "$@") > "$LOGS/$name.log" 2>&1 &
  CHILD=$!
  wait "$CHILD"; rc=$?
  CHILD=""
  if [[ "$name" == e2e-shipped || "$name" == e2e-full ]]; then
    node "$ARTIFACT_HELPER" "$WT" "$WORK/artifacts/$name" >> "$LOGS/$name.log" 2>&1 || rc=1
  fi
  record finish "$name" "$rc"
  printf '%-20s %s\n' "$name" "$([[ "$rc" == 0 ]] && echo pass || echo FAIL)" | tee -a "$SUMMARY"
  return "$rc"
}

if ! command -v setsid >/dev/null || ! command -v timeout >/dev/null || ! command -v npm >/dev/null; then
  record block checkout prerequisite_missing
  echo "Node, npm and a POSIX Bash environment with setsid and timeout are required." >&2
  exit 2
fi

record start checkout
if git -C "$ROOT" worktree add --detach "$WT" "$SHA" > "$LOGS/checkout.log" 2>&1; then
  WT_CREATED=1
  record finish checkout 0
else
  record finish checkout 1
  exit 1
fi
step install-web "$WT" env "${INSTALL_ENV[@]}" npm ci --no-audit --no-fund || exit 1
step install-api "$WT/server" env "${INSTALL_ENV[@]}" npm ci --no-audit --no-fund || exit 1

step lint "$WT" npm exec --no -- eslint .
step lint-debt "$WT" node scripts/lint-debt.mjs
step typecheck "$WT" npm run typecheck
step test "$WT" npm test
if step build "$WT" npm run build; then
  step bundle-scope "$WT" npm run check:bundle-scope
else
  record block bundle-scope dependency_failed
fi
step extension-package "$WT" npm run check:extension
step api-typecheck "$WT/server" npm run typecheck
step api-test "$WT/server" npm test

if [[ "${CHECK_DISPOSABLE_LOCAL:-}" != true ]]; then
  record block database-setup disposable_environment_required
  echo "Database/browser checks need CHECK_DISPOSABLE_LOCAL=true and explicitly selected local services." >&2
  exit 1
fi
case "${PGHOST:-}" in localhost|127.0.0.1|::1) ;; *)
  record block database-setup unsafe_endpoint
  echo "PGHOST must explicitly name a loopback test server." >&2; exit 2 ;;
esac
if ! [[ "${PGPORT:-5432}" =~ ^[0-9]+$ ]] || [[ "${PGPORT:-5432}" -lt 1 || "${PGPORT:-5432}" -gt 65535 ]]; then
  record block database-setup unsafe_endpoint; exit 2
fi
if ! command -v psql >/dev/null; then record block database-setup prerequisite_missing; exit 2; fi

record start database-setup
setup_database() {
  # Names and passwords are generated hex, never interpolated user input.
  admin_psql -c "CREATE ROLE \"$ADMIN_ROLE\" LOGIN PASSWORD '$PASSWORD' BYPASSRLS CREATEDB CREATEROLE" || return 1
  ADMIN_CREATED=1
  admin_psql -c "CREATE ROLE \"$API_ROLE\" LOGIN PASSWORD '$PASSWORD'" || return 1
  API_CREATED=1
  admin_psql -c "CREATE DATABASE \"$DB\" OWNER \"$ADMIN_ROLE\"" || return 1
  DB_CREATED=1
}
if setup_database > "$LOGS/database-setup.log" 2>&1; then
  record finish database-setup 0
else
  record finish database-setup 1; exit 1
fi
HOST="$PGHOST"
[[ "$HOST" == ::1 ]] && HOST='[::1]'
TEST_ENV=(
  "DATABASE_URL=postgres://$API_ROLE:$PASSWORD@$HOST:${PGPORT:-5432}/$DB"
  "DATABASE_ADMIN_URL=postgres://$ADMIN_ROLE:$PASSWORD@$HOST:${PGPORT:-5432}/$DB"
  "JWT_SIGNING_KEY=ci-signing-key-that-is-long-enough-to-pass-validation"
  "TOTP_ENCRYPTION_KEY=dGVzdC1vbmx5LXRvdHAta2V5LTMyLWJ5dGVzLXh4eHg="
  "ENFORCE_DATABASE_RLS=true" "CORS_ORIGINS=http://localhost:5173"
  "SCHEDULER_DISABLED=true" "AI_CLINICAL_FUNCTIONS_ENABLED=false"
  "MAIL_CAPTURE_DIR=$WORK/mail"
)
grant_roles() {
  admin_psql -c "GRANT authenticated, service_role TO \"$API_ROLE\"; GRANT service_role TO \"$ADMIN_ROLE\""
}
if step migrate "$WT/server" npm run migrate; then
  record start grant-roles
  if grant_roles > "$LOGS/grant-roles.log" 2>&1; then
    record finish grant-roles 0
  else
    record finish grant-roles 1
    echo "Role membership setup failed; database checks were not run." >&2; exit 1
  fi
  step check-schema "$WT/server" npm run check:schema
  step check-types "$WT/server" npm run check:types
  step check-queries "$WT/server" npm run check:queries
  step db-test "$WT/server" npm test
else
  exit 1
fi

if [[ "$NO_E2E" == 1 ]]; then
  for check in storage-create e2e-environment e2e-migrate e2e-seed e2e-build e2e-shipped e2e-build-full e2e-reseed e2e-full; do
    record block "$check" skipped_by_request
  done
  echo "Browser checks were skipped; this is incomplete release evidence."
  exit 1
fi

record start storage-create
if storage create > "$LOGS/storage-create.log" 2>&1; then
  STORAGE_CREATED=1; record finish storage-create 0
else
  record finish storage-create 1; exit 1
fi
record start e2e-environment
if storage qualify > "$LOGS/e2e-environment.log" 2>&1 \
  && admin_psql -c "CREATE DATABASE \"$E2EDB\" OWNER \"$ADMIN_ROLE\"" >> "$LOGS/e2e-environment.log" 2>&1; then
  E2EDB_CREATED=1; record finish e2e-environment 0
else
  record finish e2e-environment 1; exit 1
fi
TEST_ENV=(
  "DATABASE_URL=postgres://$API_ROLE:$PASSWORD@$HOST:${PGPORT:-5432}/$E2EDB"
  "DATABASE_ADMIN_URL=postgres://$ADMIN_ROLE:$PASSWORD@$HOST:${PGPORT:-5432}/$E2EDB"
  "JWT_SIGNING_KEY=ci-signing-key-that-is-long-enough-to-pass-validation"
  "TOTP_ENCRYPTION_KEY=dGVzdC1vbmx5LXRvdHAta2V5LTMyLWJ5dGVzLXh4eHg="
  "ENFORCE_DATABASE_RLS=true" "CORS_ORIGINS=http://localhost:4173" "CI=true"
  "SCHEDULER_DISABLED=true" "RATE_LIMIT_MAX_PER_MINUTE=5000" "REFRESH_REQUESTS_PER_MINUTE=5000"
  "AI_GATEWAY_URL=http://127.0.0.1:8788/v1/chat/completions" "AI_GATEWAY_API_KEY=stub-key-not-used-by-the-stub-gateway"
  "AI_CLINICAL_FUNCTIONS_ENABLED=false" "S3_ENDPOINT=$CHECK_STORAGE_ENDPOINT" "S3_BUCKET=$BUCKET"
  # Source-linked draft suggestions stay off, as they ship, and the shared
  # browser pass checks that. scripts/e2e-shipped.sh turns them on only for the
  # specs tagged @care-drafts-enabled, against the stub gateway above.
  "AI_CARE_DRAFTS_ENABLED=false"
  "AWS_ACCESS_KEY_ID=$CHECK_STORAGE_ACCESS_KEY" "AWS_SECRET_ACCESS_KEY=$CHECK_STORAGE_SECRET_KEY"
  "AWS_REGION=ca-central-1" "AWS_EC2_METADATA_DISABLED=true" "MAIL_CAPTURE_DIR=$WORK/mail"
)
[[ -n "${E2E_CHROMIUM_PATH:-}" ]] && TEST_ENV+=("E2E_CHROMIUM_PATH=$E2E_CHROMIUM_PATH")
if step e2e-migrate "$WT/server" npm run migrate; then
  step e2e-seed "$WT/server" npm exec --no -- tsx scripts/seed-e2e.ts \
    && step e2e-build "$WT" npm run build \
    && step e2e-shipped "$WT" bash scripts/e2e-shipped.sh
  if step e2e-build-full "$WT" npm run build:full-surface; then
    TEST_ENV+=("AI_CLINICAL_FUNCTIONS_ENABLED=true")
    step e2e-reseed "$WT/server" npm exec --no -- tsx scripts/seed-e2e.ts \
      && step e2e-full "$WT" npm exec --no -- playwright test --grep @full-surface
  fi
fi
echo "Local checks finished. Missing or failed checks remain blocking; see $EVIDENCE"
