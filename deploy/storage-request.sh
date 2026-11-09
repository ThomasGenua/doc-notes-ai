#!/usr/bin/env bash
# Only for idempotent synthetic storage probes. Never retry an HTTP rejection
# or a failed CORS/encryption assertion. Bound individual calls and total tries.
storage_request() {
  local attempt status
  for attempt in 1 2 3 4 5; do
    if curl --connect-timeout 2 --max-time 5 "$@"; then
      return 0
    else
      status=$?
    fi
    case "$status" in
      7|28|52|56) ;;
      *) return "$status" ;;
    esac
    if [[ "$attempt" == 5 ]]; then return "$status"; fi
    sleep 1
  done
}
