import { isProduction } from '../config.js';

/**
 * Clinical object storage is a different bucket from encrypted backups.
 *
 * Mixing them would put encounter audio next to age-encrypted dumps, or worse,
 * apply object-lock / lifecycle rules meant for one to the other. Production
 * refuses to start a clinical upload against an unset bucket or against the
 * backup destination.
 */
export function clinicalBucket(): string {
  const bucket = process.env.S3_BUCKET;
  if (isProduction && !bucket) {
    throw new Error('S3_BUCKET is not configured; refusing clinical uploads in production');
  }
  const name = bucket ?? 'patient-documents';
  const backupDest = process.env.BACKUP_S3_DEST ?? '';
  const backupBucket = backupDest.replace(/^s3:\/\//, '').split('/')[0];
  if (backupBucket && name === backupBucket) {
    throw new Error('S3_BUCKET must not be the same bucket as BACKUP_S3_DEST');
  }
  return name;
}

export function clinicalBucketOwner(): string | undefined {
  const owner = process.env.S3_EXPECTED_BUCKET_OWNER?.trim();
  return owner || undefined;
}

export function clinicalObject(key: string): {
  Bucket: string;
  Key: string;
  ExpectedBucketOwner?: string;
} {
  const owner = clinicalBucketOwner();
  return {
    Bucket: clinicalBucket(),
    Key: key,
    ...(owner ? { ExpectedBucketOwner: owner } : {}),
  };
}
