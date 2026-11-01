#!/bin/bash
# Fresh Compose volumes only. Existing volumes need an explicit operator migration.
set -euo pipefail
: "${GPTDOC_ADMIN_PASSWORD:?required}" "${GPTDOC_API_PASSWORD:?required}"
psql -X -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" <<'SQL'
\getenv admin_password GPTDOC_ADMIN_PASSWORD
\getenv api_password GPTDOC_API_PASSWORD
CREATE ROLE gptdoc_admin LOGIN PASSWORD :'admin_password' BYPASSRLS CREATEDB CREATEROLE;
CREATE ROLE gptdoc_api LOGIN PASSWORD :'api_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
-- Create the privileged group as the init superuser, not as the runtime login.
CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
GRANT service_role TO gptdoc_admin WITH ADMIN OPTION;
CREATE DATABASE gptdoc OWNER gptdoc_admin;
SQL
