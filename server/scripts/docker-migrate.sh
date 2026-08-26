#!/bin/sh
# First-boot migrate + role grant, the sequence CI verifies natively.
#
# SERVER_ROOT / REPO_ROOT flatten the image layout: supabase/migrations lives
# next to server migrations, not two directories up.
set -eu

export SERVER_ROOT="${SERVER_ROOT:-/app}"
export REPO_ROOT="${REPO_ROOT:-/app}"

if [ -z "${DATABASE_ADMIN_URL:-}" ]; then
  echo "docker-migrate: DATABASE_ADMIN_URL is required" >&2
  exit 1
fi

node dist/migrate.js

# The bootstrap creates authenticated / service_role; the API login role has
# to inherit them. Same statements as the CI Database job.
psql "$DATABASE_ADMIN_URL" -v ON_ERROR_STOP=1 -c \
  "GRANT authenticated, service_role TO gptdoc_api; GRANT service_role TO gptdoc_admin;"
