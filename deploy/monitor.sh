#!/usr/bin/env bash
# Run from a machine outside the deployment. Exits non-zero and optionally
# posts a PHI-free JSON alert when any production invariant fails.
set -euo pipefail

API_BASE_URL="${API_BASE_URL:?set API_BASE_URL, e.g. https://api.example.ca}"
APP_BASE_URL="${APP_BASE_URL:?set APP_BASE_URL, e.g. https://app.example.ca}"
CRON_SECRET="${CRON_SECRET:?set CRON_SECRET}"
DISK_PATH="${DISK_PATH:-}"
DISK_MAX_PERCENT="${DISK_MAX_PERCENT:-85}"
TLS_MIN_SECONDS="${TLS_MIN_SECONDS:-1209600}"
failures=()

check_url() {
  local label=$1 url=$2
  shift 2
  if ! curl --fail --silent --show-error --max-time 15 "$@" "$url" >/dev/null; then
    failures+=("$label")
  fi
}

check_url "API liveness failed" "$API_BASE_URL/health"
check_url "API readiness failed" "$API_BASE_URL/ready"
check_url "frontend failed" "$APP_BASE_URL/"
check_url "jobs, backups, restore drill, or login security degraded" \
  "$API_BASE_URL/ops/status" -H "X-Cron-Secret: $CRON_SECRET"

for url in "$API_BASE_URL" "$APP_BASE_URL"; do
  host="${url#*://}"
  host="${host%%/*}"
  host="${host%%:*}"
  if ! echo | openssl s_client -servername "$host" -connect "$host:443" 2>/dev/null \
      | openssl x509 -checkend "$TLS_MIN_SECONDS" -noout >/dev/null 2>&1; then
    failures+=("TLS certificate for $host expires within $TLS_MIN_SECONDS seconds")
  fi
done

# When this script is also installed on the Docker host, include disk pressure.
# An external monitor should leave DISK_PATH unset and use the host agent from
# its infrastructure provider instead.
if [[ -n "$DISK_PATH" ]]; then
  used="$(df -P "$DISK_PATH" | awk 'NR == 2 { gsub(/%/, "", $5); print $5 }')"
  if [[ -z "$used" || "$used" -ge "$DISK_MAX_PERCENT" ]]; then
    failures+=("disk usage is ${used:-unknown}% on $DISK_PATH")
  fi
fi

if [[ ${#failures[@]} -eq 0 ]]; then
  echo "monitor: healthy"
  exit 0
fi

message="GPTDoc production check failed: $(IFS='; '; echo "${failures[*]}")"
echo "$message" >&2
if [[ -n "${ALERT_WEBHOOK_URL:-}" ]]; then
  payload="$(MESSAGE="$message" node -e 'process.stdout.write(JSON.stringify({text: process.env.MESSAGE}))')"
  curl --fail --silent --show-error \
    -H 'Content-Type: application/json' \
    --data "$payload" \
    "$ALERT_WEBHOOK_URL" >/dev/null || true
fi
exit 1
