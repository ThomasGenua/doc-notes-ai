#!/usr/bin/env bash
# Object storage for browser tests and local end-to-end runs.
#
# Production clinical objects stay in AWS ca-central-1. This script is only
# the stand-in those tests talk to with the real S3 client: presigned PUT,
# SSE-S3 (AES256), a private bucket, and browser CORS. It does not mock the
# storage API.
#
# minio/minio was removed from Docker Hub (the Hub API returns 404 for the
# repository). quay.io/minio/minio answers anonymous token requests with an
# empty pull grant and marks the repository disabled, so that registry cannot
# be pulled either. The image below is the last community MinIO release still
# published for anonymous pull, pinned by digest so a moved tag cannot swap
# the binary. It is a temporary CI dependency, not a production datastore.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/storage-request.sh"
source "$(dirname "${BASH_SOURCE[0]}")/storage-s3.sh"

IMAGE="${OBJECT_STORAGE_IMAGE:-bitnamilegacy/minio:2025.7.23-debian-12-r5@sha256:6dabb4a2088c9a79908de3bc05f4586c23ad2182c8908e7e3acbf61c1467fb20}"
NAME="${OBJECT_STORAGE_CONTAINER:-gptdoc-object-storage}"
PORT="${OBJECT_STORAGE_PORT:-9000}"
CONSOLE_PORT="${OBJECT_STORAGE_CONSOLE_PORT:-9001}"
ENDPOINT="${OBJECT_STORAGE_ENDPOINT:-http://127.0.0.1:$PORT}"
BUCKET="${S3_BUCKET:-patient-documents}"
# MinIO implements browser CORS at the server level. Its S3 PutBucketCors
# endpoint returns NotImplemented; AWS production bucket CORS is configured
# separately (docs/deployment.md). Include an alternate local preview origin
# here when E2E_PREVIEW_PORT is changed.
CORS_ORIGINS="${OBJECT_STORAGE_CORS_ORIGINS:-http://localhost:4173,http://localhost:5173}"
# Test-only. It encrypts nothing that outlives the job.
KMS_KEY="${OBJECT_STORAGE_KMS_KEY:-gptdoc-e2e:Z3B0ZG9jLWUyZS10ZXN0LWtleS1ub3QtYS1zZWNyZXQ=}"

stop() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
}

if [[ "${1:-start}" == "stop" ]]; then
  stop
  exit 0
fi

stop
network_args=()
[[ -z "${OBJECT_STORAGE_NETWORK:-}" ]] || network_args=(--network "$OBJECT_STORAGE_NETWORK")
docker run -d --name "$NAME" "${network_args[@]}" -p "127.0.0.1:$PORT:9000" -p "127.0.0.1:$CONSOLE_PORT:9001" \
  -e MINIO_ROOT_USER=minioadmin \
  -e MINIO_ROOT_PASSWORD=minioadmin \
  -e MINIO_KMS_SECRET_KEY="$KMS_KEY" \
  -e MINIO_API_CORS_ALLOW_ORIGIN="$CORS_ORIGINS" \
  "$IMAGE"

ready=0
for _ in $(seq 1 40); do
  if curl --connect-timeout 2 --max-time 5 -fsS "$ENDPOINT/minio/health/ready" >/dev/null; then
    ready=1
    break
  fi
  sleep 2
done
if [[ "$ready" != 1 ]]; then
  echo "object storage did not become ready" >&2
  docker logs "$NAME" >&2 || true
  exit 1
fi

export AWS_ACCESS_KEY_ID=minioadmin AWS_SECRET_ACCESS_KEY=minioadmin AWS_DEFAULT_REGION="${AWS_REGION:-ca-central-1}"
# One bucket creator only. MINIO_DEFAULT_BUCKETS runs asynchronously after
# liveness and races this head/create pair (404 followed by AlreadyOwnedByYou).
# Confirm bucket access before any browser checks or uploads. A successful
# health request alone does not establish that authenticated S3 calls are ready.
storage_ensure_bucket "$ENDPOINT" "$BUCKET" "$AWS_DEFAULT_REGION"

# Prove the actual browser preflight for every configured origin, including
# the SSE header the API signs. CORS is not permission to read private objects.
work_dir=$(mktemp -d)
trap 'rm -f "$work_dir/preflight" "$work_dir/smoke.bin" "$work_dir/download.bin"; rmdir "$work_dir"' EXIT
IFS=',' read -r -a origins <<< "$CORS_ORIGINS"
for origin in "${origins[@]}"; do
  storage_request -fsS -D "$work_dir/preflight" -o /dev/null -X OPTIONS "$ENDPOINT/$BUCKET/cors-probe" \
    -H "Origin: $origin" \
    -H 'Access-Control-Request-Method: PUT' \
    -H 'Access-Control-Request-Headers: content-type,x-amz-server-side-encryption,x-amz-checksum-sha256,if-none-match'
  grep -iFx "access-control-allow-origin: $origin" < <(tr -d '\r' < "$work_dir/preflight") >/dev/null
  grep -i 'access-control-allow-headers:.*content-type' "$work_dir/preflight" >/dev/null
  grep -i 'access-control-allow-headers:.*x-amz-server-side-encryption' "$work_dir/preflight" >/dev/null
  grep -i 'access-control-allow-headers:.*x-amz-checksum-sha256' "$work_dir/preflight" >/dev/null
  grep -i 'access-control-allow-headers:.*if-none-match' "$work_dir/preflight" >/dev/null
  grep -i 'access-control-allow-methods:.*PUT' "$work_dir/preflight" >/dev/null
done
storage_request -sS -D "$work_dir/preflight" -o /dev/null -X OPTIONS "$ENDPOINT/$BUCKET/cors-probe" \
  -H 'Origin: https://unapproved.example.test' \
  -H 'Access-Control-Request-Method: PUT'
if grep -qi 'access-control-allow-origin:' "$work_dir/preflight"; then
  echo "object storage allowed an unconfigured browser origin" >&2
  exit 1
fi

printf 'synthetic storage smoke\n' > "$work_dir/smoke.bin"
storage_s3 --endpoint-url "$ENDPOINT" s3api put-object \
  --bucket "$BUCKET" --key smoke.bin \
  --server-side-encryption AES256 --body "$work_dir/smoke.bin" >/dev/null
encryption=$(storage_s3 --endpoint-url "$ENDPOINT" s3api head-object \
  --bucket "$BUCKET" --key smoke.bin --query ServerSideEncryption --output text)
[[ "$encryption" == AES256 ]] || { echo "object storage did not retain SSE-S3" >&2; exit 1; }
storage_s3 --endpoint-url "$ENDPOINT" s3api get-object \
  --bucket "$BUCKET" --key smoke.bin "$work_dir/download.bin" >/dev/null
cmp "$work_dir/smoke.bin" "$work_dir/download.bin"
anonymous_status=$(storage_request -sS -o /dev/null -w '%{http_code}' "$ENDPOINT/$BUCKET/smoke.bin")
[[ "$anonymous_status" == 403 ]] || { echo "object storage allowed an unsigned object read ($anonymous_status)" >&2; exit 1; }
storage_s3 --endpoint-url "$ENDPOINT" s3api delete-object --bucket "$BUCKET" --key smoke.bin >/dev/null
echo "object storage ready at $ENDPOINT bucket $BUCKET"
