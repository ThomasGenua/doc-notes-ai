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

IMAGE="${OBJECT_STORAGE_IMAGE:-bitnamilegacy/minio:2025.7.23-debian-12-r5@sha256:6dabb4a2088c9a79908de3bc05f4586c23ad2182c8908e7e3acbf61c1467fb20}"
NAME="${OBJECT_STORAGE_CONTAINER:-gptdoc-object-storage}"
ENDPOINT="${OBJECT_STORAGE_ENDPOINT:-http://127.0.0.1:9000}"
BUCKET="${S3_BUCKET:-patient-documents}"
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
docker run -d --name "$NAME" -p 9000:9000 -p 9001:9001 \
  -e MINIO_ROOT_USER=minioadmin \
  -e MINIO_ROOT_PASSWORD=minioadmin \
  -e MINIO_DEFAULT_BUCKETS="$BUCKET" \
  -e MINIO_KMS_SECRET_KEY="$KMS_KEY" \
  "$IMAGE"

ready=0
for _ in $(seq 1 40); do
  if curl -fsS "$ENDPOINT/minio/health/live" >/dev/null; then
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
aws --endpoint-url "$ENDPOINT" s3api head-bucket --bucket "$BUCKET" \
  || aws --endpoint-url "$ENDPOINT" s3 mb "s3://$BUCKET"

# The browser uploads with a presigned PUT from the app origin. Without this
# rule the preflight fails and the API never sees the request.
cat >/tmp/gptdoc-bucket-cors.json <<'JSON'
{
  "CORSRules": [
    {
      "AllowedOrigins": ["http://localhost:4173", "http://localhost:5173"],
      "AllowedMethods": ["PUT", "GET", "HEAD"],
      "AllowedHeaders": ["Content-Type", "x-amz-server-side-encryption"],
      "ExposeHeaders": ["ETag"],
      "MaxAgeSeconds": 3000
    }
  ]
}
JSON
aws --endpoint-url "$ENDPOINT" s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration file:///tmp/gptdoc-bucket-cors.json
curl -fsS -D - -o /dev/null -X OPTIONS "$ENDPOINT/$BUCKET/cors-probe" \
  -H 'Origin: http://localhost:4173' \
  -H 'Access-Control-Request-Method: PUT' \
  -H 'Access-Control-Request-Headers: content-type,x-amz-server-side-encryption' \
  | grep -i 'access-control-allow-origin: http://localhost:4173' >/dev/null

echo smoke > /tmp/gptdoc-storage-smoke.bin
aws --endpoint-url "$ENDPOINT" s3api put-object \
  --bucket "$BUCKET" --key smoke.bin \
  --server-side-encryption AES256 --body /tmp/gptdoc-storage-smoke.bin >/dev/null
aws --endpoint-url "$ENDPOINT" s3api delete-object --bucket "$BUCKET" --key smoke.bin >/dev/null
rm -f /tmp/gptdoc-storage-smoke.bin /tmp/gptdoc-bucket-cors.json
echo "object storage ready at $ENDPOINT bucket $BUCKET"
