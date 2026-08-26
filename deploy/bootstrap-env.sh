#!/usr/bin/env bash
# Write a compose .env with generated secrets.
#
# Copying deploy/compose.env.example by hand leaves JWT_SIGNING_KEY empty,
# and compose then refuses to start. This is the first-boot step that
# actually produces values. It will not overwrite an existing .env unless
# you pass --force — a clinic that already has keys should not lose them
# because someone re-ran a setup script.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${ENV_FILE:-$ROOT/.env}"
EXAMPLE="$ROOT/deploy/compose.env.example"
FORCE=0

for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    -h|--help)
      echo "Usage: deploy/bootstrap-env.sh [--force]"
      echo "Writes $DEST from $EXAMPLE with generated secrets."
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

if [[ ! -f "$EXAMPLE" ]]; then
  echo "missing $EXAMPLE" >&2
  exit 1
fi

if [[ -f "$DEST" && "$FORCE" -ne 1 ]]; then
  echo "$DEST already exists. Pass --force to replace it (you will lose current values)."
  exit 0
fi

if ! command -v node >/dev/null 2>&1; then
  echo "node is required to generate secrets" >&2
  exit 1
fi

DEST="$DEST" EXAMPLE="$EXAMPLE" node --input-type=module <<'NODE'
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const dest = process.env.DEST;
const example = process.env.EXAMPLE;
if (!dest || !example) {
  throw new Error('DEST and EXAMPLE must be set');
}

const generated = {
  POSTGRES_SUPERUSER_PASSWORD: randomBytes(24).toString('base64url'),
  GPTDOC_ADMIN_PASSWORD: randomBytes(24).toString('base64url'),
  GPTDOC_API_PASSWORD: randomBytes(24).toString('base64url'),
  JWT_SIGNING_KEY: randomBytes(64).toString('base64url'),
  TOTP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  CRON_SECRET: randomBytes(32).toString('base64url'),
};

const source = readFileSync(example, 'utf8');
const out = source.replace(
  /^(POSTGRES_SUPERUSER_PASSWORD|GPTDOC_ADMIN_PASSWORD|GPTDOC_API_PASSWORD|JWT_SIGNING_KEY|TOTP_ENCRYPTION_KEY|CRON_SECRET)=.*$/gm,
  (line, key) => `${key}=${generated[key]}`,
);

writeFileSync(dest, out, { mode: 0o600 });
NODE

echo "Wrote $DEST with generated database passwords, JWT, TOTP and cron secrets."
echo "Review AI_GATEWAY_* and BACKUP_* before compose up."
echo "BACKUP_ALLOW_PLAINTEXT is true in the example — demo only. Do not leave it on where patients are seen."
