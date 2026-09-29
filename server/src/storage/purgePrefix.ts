import { S3Client, ListObjectsV2Command, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { clinicalBucket, clinicalBucketOwner, clinicalEndpoint, clinicalObject } from './config.js';
import { ownsKey } from './ownsKey.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether this deployment has a clinical object store to clear.
 *
 * `S3_BUCKET` is what production refuses to start without and what every
 * environment that stores files sets; with it unset, clinicalBucket() falls
 * back to a name that only exists on a developer's machine and any call would
 * go to the real AWS endpoint with no credentials.
 */
export function objectStoreConfigured(): boolean {
  return Boolean(process.env.S3_BUCKET?.trim());
}

/**
 * Deletes every object stored under one physician's `<userId>/` prefix — the
 * documents, photos and encounter audio the first path segment names them the
 * owner of (see ownsKey). Used when the account itself is deleted, so nothing
 * clinical stays behind in a bucket with no row left that could point at it.
 *
 * The prefix is built here from a validated UUID rather than taken from the
 * caller: an empty or short prefix on this call would list the whole bucket.
 * Every listed key is also checked with ownsKey before it is deleted.
 *
 * Throws on the first failure. Objects already deleted stay deleted, and a
 * second call picks up the rest.
 */
export async function purgeObjectsOwnedBy(userId: string): Promise<{ deleted: number }> {
  if (!UUID.test(userId)) throw new Error('purgeObjectsOwnedBy needs a user id');

  const endpoint = clinicalEndpoint();
  const region = process.env.AWS_REGION ?? 'ca-central-1';
  const s3 = new S3Client(endpoint ? { region, endpoint, forcePathStyle: true } : { region });
  const prefix = `${userId}/`;

  let deleted = 0;
  let token: string | undefined;
  try {
    do {
      const owner = clinicalBucketOwner();
      const page = await s3.send(
        new ListObjectsV2Command({
          Bucket: clinicalBucket(),
          Prefix: prefix,
          ContinuationToken: token,
          ...(owner ? { ExpectedBucketOwner: owner } : {}),
        }),
      );
      for (const object of page.Contents ?? []) {
        if (!object.Key || !ownsKey(object.Key, userId)) continue;
        await s3.send(new DeleteObjectCommand(clinicalObject(object.Key)));
        deleted++;
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  } finally {
    s3.destroy();
  }
  return { deleted };
}
