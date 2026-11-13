#!/usr/bin/env bash
# Bounded startup recovery for the disposable E2E store, not production writes.
# The image can answer health checks while its startup process is still settling.
storage_s3() {
  local attempt output status
  for attempt in 1 2 3 4 5; do
    if output=$(AWS_MAX_ATTEMPTS=1 AWS_PAGER='' aws --cli-connect-timeout 2 --cli-read-timeout 5 "$@" 2>&1); then
      printf '%s' "$output"
      return 0
    else
      status=$?
    fi
    case "$output" in
      *'Connection was closed'*|*'Could not connect to the endpoint URL'*|*'Connect timeout'*|*'Read timeout'*|*'Connection reset by peer'*|*'(503)'*|*'(ServiceUnavailable)'*|*'(SlowDown)'*|*'(RequestTimeout)'*) ;;
      *) printf '%s\n' "$output" >&2; return "$status" ;;
    esac
    if [[ "$attempt" == 5 ]]; then
      printf '%s\n' "$output" >&2
      return "$status"
    fi
    sleep 1
  done
}

storage_bucket_missing() {
  [[ "$1" == *'(404)'* || "$1" == *'(NoSuchBucket)'* || "$1" == *'(NotFound)'* ]]
}

storage_ensure_bucket() {
  local endpoint=$1 bucket=$2 region=$3 output attempt
  if output=$(storage_s3 --endpoint-url "$endpoint" s3api head-bucket --bucket "$bucket" 2>&1); then
    return 0
  fi
  # A failed HEAD is not necessarily a missing bucket: never create after a 403.
  if ! storage_bucket_missing "$output"; then
    printf '%s\n' "$output" >&2
    return 1
  fi
  local region_args=()
  [[ "$region" == us-east-1 ]] || region_args=(--create-bucket-configuration "LocationConstraint=$region")
  if ! output=$(storage_s3 --endpoint-url "$endpoint" s3api create-bucket --bucket "$bucket" "${region_args[@]}" 2>&1); then
    # A create whose response was lost may have succeeded. Only our ownership
    # conflict is acceptable, and it still has to pass the HEAD below.
    if [[ "$output" != *'(BucketAlreadyOwnedByYou)'* ]]; then
      printf '%s\n' "$output" >&2
      return 1
    fi
  fi
  for attempt in 1 2 3 4 5; do
    if output=$(storage_s3 --endpoint-url "$endpoint" s3api head-bucket --bucket "$bucket" 2>&1); then
      return 0
    fi
    if ! storage_bucket_missing "$output" || [[ "$attempt" == 5 ]]; then
      printf 'Test bucket did not become accessible: %s\n' "$output" >&2
      return 1
    fi
    sleep 1
  done
}
