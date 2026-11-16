#!/usr/bin/env bash
#
# Creates the off-machine backup bucket described in docs/backup-and-restore.md.
#
# Run it with credentials for the SEPARATE backup AWS account — never the
# account that runs the database or the API. That separation is the point: a
# compromise of the application account must not be able to delete history.
#
#   AWS_PROFILE=gptdoc-backup deploy/provision-backup-bucket.sh \
#     --bucket gptdoc-backups-<clinic> \
#     --prefix prod \
#     --app-principal arn:aws:iam::<APP_ACCOUNT_ID>:user/gptdoc-api \
#     --retention-days <N> \
#     --expire-days <M> \
#     [--dry-run]
#
# Retention and expiry have no defaults on purpose. They are a decision with a
# stated period behind it, made by whoever carries the record-keeping
# obligation, not a number this script invents. COMPLIANCE mode means nobody,
# including the backup account's root user, can shorten it once set.
#
# Prints the IAM policy to attach to --app-principal in the application
# account; cross-account access needs both sides to allow it.

set -euo pipefail

REGION=ca-central-1
BUCKET='' PREFIX='prod' PRINCIPAL='' RETENTION='' EXPIRE='' DRY_RUN=0

usage() { sed -n '9,16p' "$0" >&2; exit 2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --bucket) BUCKET="$2"; shift 2 ;;
    --prefix) PREFIX="${2%/}"; shift 2 ;;
    --app-principal) PRINCIPAL="$2"; shift 2 ;;
    --retention-days) RETENTION="$2"; shift 2 ;;
    --expire-days) EXPIRE="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    *) usage ;;
  esac
done

[[ -n "$BUCKET" && -n "$PRINCIPAL" && -n "$RETENTION" && -n "$EXPIRE" ]] || usage
[[ "$RETENTION" =~ ^[1-9][0-9]*$ && "$EXPIRE" =~ ^[1-9][0-9]*$ ]] || {
  echo "provision: --retention-days and --expire-days must be positive integers" >&2; exit 2; }
(( EXPIRE >= RETENTION )) || {
  echo "provision: --expire-days must be >= --retention-days (S3 cannot expire a locked version)" >&2; exit 2; }
[[ "$PRINCIPAL" =~ ^arn:aws:iam::([0-9]{12}):(user|role)/.+$ ]] || {
  echo "provision: --app-principal must be an IAM user or role ARN" >&2; exit 2; }
APP_ACCOUNT="${BASH_REMATCH[1]}"

run() {
  if (( DRY_RUN )); then printf 'DRY-RUN:'; printf ' %q' "$@"; echo; else "$@"; fi
}

if (( DRY_RUN )); then
  BACKUP_ACCOUNT='<BACKUP_ACCOUNT_ID>'
else
  command -v aws > /dev/null || { echo "provision: the aws CLI is required" >&2; exit 1; }
  BACKUP_ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
fi
if [[ "$BACKUP_ACCOUNT" == "$APP_ACCOUNT" ]]; then
  echo "provision: REFUSED — these credentials are for account $APP_ACCOUNT, the same account as" >&2
  echo "           the application principal. Use the separate backup account." >&2
  exit 1
fi

# Object Lock can only be turned on at creation, and turning it on enables
# versioning, which can then never be suspended.
run aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" \
  --create-bucket-configuration "LocationConstraint=$REGION" \
  --object-lock-enabled-for-bucket

run aws s3api put-public-access-block --bucket "$BUCKET" \
  --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

run aws s3api put-bucket-ownership-controls --bucket "$BUCKET" \
  --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'

run aws s3api put-bucket-encryption --bucket "$BUCKET" \
  --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'

run aws s3api put-object-lock-configuration --bucket "$BUCKET" \
  --object-lock-configuration \
  "{\"ObjectLockEnabled\":\"Enabled\",\"Rule\":{\"DefaultRetention\":{\"Mode\":\"COMPLIANCE\",\"Days\":$RETENTION}}}"

# Expiry adds a delete marker; the locked version itself is only removed once
# its retention has run out, which is why expire >= retention.
run aws s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" \
  --lifecycle-configuration "{\"Rules\":[
    {\"ID\":\"expire-backups\",\"Status\":\"Enabled\",\"Filter\":{\"Prefix\":\"\"},
     \"Expiration\":{\"Days\":$EXPIRE},
     \"NoncurrentVersionExpiration\":{\"NoncurrentDays\":1},
     \"AbortIncompleteMultipartUpload\":{\"DaysAfterInitiation\":7}},
    {\"ID\":\"clean-delete-markers\",\"Status\":\"Enabled\",\"Filter\":{\"Prefix\":\"\"},
     \"Expiration\":{\"ExpiredObjectDeleteMarker\":true}}]}"

# The application may write and verify backups under its prefix, and read the
# bucket settings `npm run backup:check -- --live` inspects. No delete, no
# policy or lock changes. Every request must use TLS.
POLICY=$(cat <<JSON
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AppWritesBackups",
      "Effect": "Allow",
      "Principal": {"AWS": "$PRINCIPAL"},
      "Action": ["s3:PutObject", "s3:GetObject"],
      "Resource": "arn:aws:s3:::$BUCKET/$PREFIX/*"
    },
    {
      "Sid": "AppReadsBucketSettings",
      "Effect": "Allow",
      "Principal": {"AWS": "$PRINCIPAL"},
      "Action": [
        "s3:GetBucketLocation",
        "s3:GetBucketVersioning",
        "s3:GetBucketObjectLockConfiguration",
        "s3:GetLifecycleConfiguration"
      ],
      "Resource": "arn:aws:s3:::$BUCKET"
    },
    {
      "Sid": "DenyInsecureTransport",
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:*",
      "Resource": ["arn:aws:s3:::$BUCKET", "arn:aws:s3:::$BUCKET/*"],
      "Condition": {"Bool": {"aws:SecureTransport": "false"}}
    }
  ]
}
JSON
)
run aws s3api put-bucket-policy --bucket "$BUCKET" --policy "$POLICY"

cat <<EOF

Done. Next, in the APPLICATION account ($APP_ACCOUNT), attach this policy to
$PRINCIPAL:

{
  "Version": "2012-10-17",
  "Statement": [
    {"Effect": "Allow", "Action": ["s3:PutObject", "s3:GetObject"],
     "Resource": "arn:aws:s3:::$BUCKET/$PREFIX/*"},
    {"Effect": "Allow", "Action": ["s3:GetBucketLocation", "s3:GetBucketVersioning",
       "s3:GetBucketObjectLockConfiguration", "s3:GetLifecycleConfiguration"],
     "Resource": "arn:aws:s3:::$BUCKET"}
  ]
}

Then set on the application host:

  BACKUP_S3_DEST=s3://$BUCKET/$PREFIX
  BACKUP_S3_EXPECTED_BUCKET_OWNER=$BACKUP_ACCOUNT
  BACKUP_REQUIRE_OBJECT_LOCK=true

and run: npm run backup:check -- --live
EOF
