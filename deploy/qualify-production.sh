#!/usr/bin/env bash
# Fail-closed production preflight, with an optional live deployment drill.
#
#   ./deploy/qualify-production.sh          # configuration only
#   ./deploy/qualify-production.sh --run    # build, start, backup, restart, probes
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"
RUN=0
[[ "${1:-}" == "--run" ]] && RUN=1
if [[ $# -gt 0 && "${1:-}" != "--run" ]]; then
  echo "usage: deploy/qualify-production.sh [--run]" >&2
  exit 2
fi
if [[ ! -f "$ENV_FILE" ]]; then
  echo "qualification: missing $ENV_FILE; run ./deploy/bootstrap-env.sh first" >&2
  exit 1
fi

ENV_FILE="$ENV_FILE" node --input-type=module <<'NODE'
import { readFileSync } from 'node:fs';

const values = {};
for (const line of readFileSync(process.env.ENV_FILE, 'utf8').split(/\r?\n/)) {
  if (!line || line.startsWith('#')) continue;
  const at = line.indexOf('=');
  if (at === -1) continue;
  values[line.slice(0, at)] = line.slice(at + 1);
}

const errors = [];
const required = (key) => {
  const value = values[key]?.trim();
  if (!value) errors.push(`${key} is required`);
  return value ?? '';
};
for (const key of [
  'POSTGRES_SUPERUSER_PASSWORD', 'GPTDOC_ADMIN_PASSWORD', 'GPTDOC_API_PASSWORD',
  'JWT_SIGNING_KEY', 'TOTP_ENCRYPTION_KEY', 'CRON_SECRET',
  'APP_DOMAIN', 'API_DOMAIN', 'TLS_EMAIL', 'VITE_PRIVACY_CONTACT',
  'AI_GATEWAY_URL', 'AI_GATEWAY_API_KEY', 'BACKUP_AGE_RECIPIENT', 'BACKUP_S3_DEST',
  'BACKUP_S3_EXPECTED_BUCKET_OWNER',
  'RESEND_API_KEY', 'MAIL_FROM', 'APP_URL', 'S3_BUCKET', 'S3_EXPECTED_BUCKET_OWNER',
]) required(key);

for (const key of ['POSTGRES_SUPERUSER_PASSWORD', 'GPTDOC_ADMIN_PASSWORD', 'GPTDOC_API_PASSWORD']) {
  if ((values[key] ?? '').startsWith('change-me')) errors.push(`${key} is still the example value`);
}
if ((values.JWT_SIGNING_KEY ?? '').length < 43) errors.push('JWT_SIGNING_KEY is too short');
if (!(values.BACKUP_AGE_RECIPIENT ?? '').startsWith('age1')) {
  errors.push('BACKUP_AGE_RECIPIENT must be an age public recipient');
}
if (!(values.BACKUP_S3_DEST ?? '').startsWith('s3://')) {
  errors.push('BACKUP_S3_DEST must be an s3:// destination');
}
if (!/^\d{12}$/.test(values.BACKUP_S3_EXPECTED_BUCKET_OWNER ?? '')) {
  errors.push('BACKUP_S3_EXPECTED_BUCKET_OWNER must be a twelve-digit AWS account id');
}
if (values.BACKUP_ALLOW_PLAINTEXT !== 'false') {
  errors.push('BACKUP_ALLOW_PLAINTEXT must be false');
}
if (values.BACKUP_REQUIRE_OBJECT_LOCK !== 'true') {
  errors.push('BACKUP_REQUIRE_OBJECT_LOCK must be true');
}
if (values.AI_DATA_BOUNDARY_ACKNOWLEDGED !== 'true') {
  errors.push('AI_DATA_BOUNDARY_ACKNOWLEDGED must be true after the completed PIA');
}
if (values.AI_GATEWAY_RESIDES_IN_CANADA !== 'true') {
  errors.push('AI_GATEWAY_RESIDES_IN_CANADA must be true for this Canadian pilot');
}
if (
  !(values.AI_GATEWAY_URL ?? '').startsWith('https://')
  || (values.AI_GATEWAY_URL ?? '').includes('ai.gateway.lovable.dev')
) {
  errors.push('AI_GATEWAY_URL must be a contracted HTTPS gateway, not the default Lovable host');
}
if (values.PILOT_TENANCY_MODE !== 'solo-clinician') {
  errors.push('PILOT_TENANCY_MODE must be solo-clinician');
}
if (values.VITE_API_URL !== `https://${values.API_DOMAIN}`) {
  errors.push('VITE_API_URL must be https://API_DOMAIN');
}
if (!(values.CORS_ORIGINS ?? '').split(',').includes(`https://${values.APP_DOMAIN}`)) {
  errors.push('CORS_ORIGINS must include https://APP_DOMAIN');
}
if (values.APP_URL !== `https://${values.APP_DOMAIN}`) {
  errors.push('APP_URL must be https://APP_DOMAIN');
}
if (!/^\d{12}$/.test(values.S3_EXPECTED_BUCKET_OWNER ?? '')) {
  errors.push('S3_EXPECTED_BUCKET_OWNER must be a twelve-digit AWS account id');
}
const backupBucket = (values.BACKUP_S3_DEST ?? '').replace(/^s3:\/\//, '').split('/')[0];
if (backupBucket && values.S3_BUCKET === backupBucket) {
  errors.push('S3_BUCKET must not be the same bucket as BACKUP_S3_DEST');
}

for (const key of ['APP_DOMAIN', 'API_DOMAIN']) {
  const value = values[key] ?? '';
  if (value.includes('://') || value.includes('/') || !value.includes('.')) {
    errors.push(`${key} must be a bare public DNS name`);
  }
}

if (errors.length) {
  console.error(`production qualification refused:\n${errors.map((e) => `  - ${e}`).join('\n')}`);
  process.exit(1);
}
console.log('qualification: required production configuration is present');
NODE

COMPOSE=(docker compose --env-file "$ENV_FILE" -f "$ROOT/docker-compose.yml" -f "$ROOT/compose.production.yml")
"${COMPOSE[@]}" config >/dev/null
echo "qualification: compose configuration is valid"

if [[ "$RUN" != "1" ]]; then
  echo "qualification: configuration-only checks passed; rerun with --run on the deployment host"
  exit 0
fi

for command in docker curl openssl; do
  command -v "$command" >/dev/null || { echo "qualification: $command is required" >&2; exit 1; }
done

# The generated file contains only KEY=VALUE lines. It is operator-owned and
# mode 0600; sourcing supplies the public domain values without printing any
# secret.
set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

"${COMPOSE[@]}" up -d --build

wait_for() {
  local url=$1
  for _ in $(seq 1 36); do
    if curl --fail --silent --show-error "$url" >/dev/null; then return 0; fi
    sleep 5
  done
  echo "qualification: timed out waiting for $url" >&2
  return 1
}

wait_for "https://$API_DOMAIN/ready"
wait_for "https://$APP_DOMAIN/"

echo | openssl s_client -servername "$API_DOMAIN" -connect "$API_DOMAIN:443" 2>/dev/null \
  | openssl x509 -checkend 1209600 -noout >/dev/null
echo "qualification: TLS, frontend and API readiness passed"

"${COMPOSE[@]}" exec -T api /app/scripts/backup.sh /var/backups/gptdoc >/dev/null
echo "qualification: encrypted, off-machine, object-locked backup passed"

"${COMPOSE[@]}" restart api >/dev/null
wait_for "https://$API_DOMAIN/ready"
echo "qualification: API restart and database reconnection passed"

curl --fail --silent --show-error \
  -H "X-Cron-Secret: $CRON_SECRET" \
  "https://$API_DOMAIN/ops/status" >/dev/null
echo "qualification: operational status is healthy (including current restore drill)"
echo "qualification: live deployment checks passed"
