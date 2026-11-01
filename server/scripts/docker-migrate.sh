#!/bin/sh
# Run the compiled tools; the runtime deliberately does not contain tsx/tsc.
set -eu
export SERVER_ROOT="${SERVER_ROOT:-/app}"
export REPO_ROOT="${REPO_ROOT:-/app}"
if [ -z "${DATABASE_ADMIN_URL:-}" ] || [ -z "${DATABASE_URL:-}" ]; then
  echo 'docker-migrate: DATABASE_ADMIN_URL and DATABASE_URL are required' >&2
  exit 1
fi
node "$SERVER_ROOT/dist/ops/scripts/migrate.js"
exec node "$SERVER_ROOT/dist/ops/scripts/grant-runtime-roles.js"
