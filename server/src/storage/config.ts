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

/**
 * Where the object store lives, when it is not AWS.
 *
 * Production talks to S3 in ca-central-1 and sets nothing here. The
 * end-to-end suite runs against a bucket of its own in the CI job, because
 * without one every upload signs a PUT to s3.ca-central-1.amazonaws.com and
 * gets a 301 — which is why encounter audio had never once made the round
 * trip in a test, and why a recording could be opened and never filled with
 * nothing reporting a problem.
 *
 * Refused in production. A misconfigured endpoint there would send patient
 * documents to whatever host the variable named, and the privacy policy
 * commits them to ca-central-1.
 */
export function clinicalEndpoint(): string | undefined {
  const endpoint = process.env.S3_ENDPOINT?.trim();
  if (!endpoint) return undefined;
  // Read at call time rather than through the boot-time `isProduction`
  // constant, which cannot be reached by a test once the module has loaded.
  // A guard against sending patient documents to the wrong host is worth
  // being able to prove, and NODE_ENV does not change under a running server.
  if (process.env.NODE_ENV === 'production') {
    throw new Error('S3_ENDPOINT is not permitted in production; clinical objects stay in ca-central-1');
  }
  return endpoint;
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
