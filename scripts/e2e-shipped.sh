#!/usr/bin/env bash
# The shipped-surface browser suite, as the pre-merge check runs it.
#
# Specs tagged @own-storage start their own synthetic object store on a fixed
# loopback port and refuse any other endpoint, so the API they talk to has to
# be started pointed at that port. Each runs in its own pass after the rest,
# with the endpoint its own guard names, and writes to its own output folder:
# Playwright empties its output folder when it starts, which would otherwise
# delete the shared pass's failure screenshots and traces. Every pass runs even
# when an earlier one fails; any failure, or a tagged spec that names no
# endpoint, fails the suite.
set -u
cd "$(dirname "$0")/.."

status=0
npm exec --no -- playwright test --grep-invert '@full-surface|@own-storage' || status=1
for spec in $(grep -l "@own-storage" e2e/*.spec.ts); do
  endpoint=$(grep -oE "S3_ENDPOINT!==?'http://127\.0\.0\.1:[0-9]+'" "$spec" | grep -oE "http://127\.0\.0\.1:[0-9]+" | head -1)
  if [[ -z "$endpoint" ]]; then
    echo "e2e-shipped: $spec is tagged @own-storage but names no loopback storage endpoint" >&2
    status=1
    continue
  fi
  S3_ENDPOINT="$endpoint" npm exec --no -- playwright test --grep @own-storage \
    --output "test-results/own-storage/$(basename "$spec" .spec.ts)" "$spec" || status=1
done
exit "$status"
