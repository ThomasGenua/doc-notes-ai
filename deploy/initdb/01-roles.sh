#!/bin/bash
# First-boot role split, mirroring the CI Database job — the tested reference
# for this sequence (.github/workflows/ci.yml). A shell script rather than a
# .sql file because the passwords come from the environment, and the postgres
# entrypoint does not pass psql variables into plain .sql files.
#
# gptdoc_api must NOT be BYPASSRLS: it is the role the API serves requests as,
# and row-level security only applies to roles it is not waived for.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" <<-EOSQL
  CREATE ROLE gptdoc_admin LOGIN PASSWORD '${GPTDOC_ADMIN_PASSWORD}' BYPASSRLS CREATEDB CREATEROLE;
  CREATE ROLE gptdoc_api LOGIN PASSWORD '${GPTDOC_API_PASSWORD}';
  CREATE DATABASE gptdoc OWNER gptdoc_admin;
EOSQL

# Role membership is granted AFTER migrations create authenticated and
# service_role; docs/deployment.md documents that step. It cannot happen here
# because the bootstrap migration has not run yet on first boot.
