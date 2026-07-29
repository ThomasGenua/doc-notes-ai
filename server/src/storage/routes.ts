import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { S3Client, DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { withActor } from '../db.js';

const BUCKET = process.env.S3_BUCKET ?? 'patient-documents';
const REGION = process.env.AWS_REGION ?? 'ca-central-1';
const URL_TTL_SECONDS = 300;

const s3 = new S3Client({ region: REGION });

/**
 * Replaces Supabase Storage. Objects are never proxied through this server —
 * it issues short-lived pre-signed URLs and the browser talks to S3 directly.
 *
 * The path convention from the Supabase bucket is preserved: the first segment
 * is the owning physician's id. Keeping it means existing rows in
 * patient_documents still resolve after the migration, and it gives a second,
 * structural check — a key that does not begin with the caller's id is refused
 * regardless of what the database says.
 *
 * The bucket must be private, in a Canadian region, and encrypted at rest. The
 * privacy policy commits to ca-central-1 for Canadian customer data.
 */
export async function storageRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', app.authenticate);

  app.post('/storage/upload-url', async (request, reply) => {
    const { fileName, contentType, patientId } = (request.body ?? {}) as {
      fileName?: string;
      contentType?: string;
      patientId?: string;
    };

    if (!fileName || !contentType) {
      return reply.status(400).send({ error: 'fileName and contentType are required' });
    }

    // The physician must own the patient the document is being filed against.
    // Checked here rather than trusted from the client, because the object
    // store has no view of the clinical record.
    if (patientId) {
      const owns = await withActor(request.actor, async (tx) => {
        const { rows } = await tx.query(
          `SELECT 1 FROM public.patients WHERE id = $1 AND physician_id = $2`,
          [patientId, request.actor.userId],
        );
        return rows.length > 0;
      });
      if (!owns) return reply.status(403).send({ error: 'Unknown patient' });
    }

    // Client-supplied names are never used as keys — they carry traversal
    // sequences, unicode confusables and, in this domain, patient names.
    const key = `${request.actor.userId}/${randomUUID()}${extensionOf(fileName)}`;

    const url = await getSignedUrl(
      s3,
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        ContentType: contentType,
        ServerSideEncryption: 'AES256',
      }),
      { expiresIn: URL_TTL_SECONDS },
    );

    return reply.send({ url, key, expiresIn: URL_TTL_SECONDS });
  });

  app.post('/storage/download-url', async (request, reply) => {
    const { key } = (request.body ?? {}) as { key?: string };
    if (!key) return reply.status(400).send({ error: 'key is required' });

    if (!ownsKey(key, request.actor.userId)) {
      return reply.status(403).send({ error: 'Not your document' });
    }

    const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), {
      expiresIn: URL_TTL_SECONDS,
    });

    return reply.send({ url, expiresIn: URL_TTL_SECONDS });
  });

  app.delete('/storage/object', async (request, reply) => {
    const { key } = (request.query ?? {}) as { key?: string };
    if (!key) return reply.status(400).send({ error: 'key is required' });

    if (!ownsKey(key, request.actor.userId)) {
      return reply.status(403).send({ error: 'Not your document' });
    }

    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
    return reply.status(204).send();
  });
}

/**
 * Exact match on the first path segment. A prefix comparison would let
 * `<uuid>-other/...` pass, and normalising away `..` first matters because
 * `<uuid>/../<other>/x` would otherwise satisfy a naive check.
 */
function ownsKey(key: string, userId: string): boolean {
  if (key.includes('..') || key.startsWith('/')) return false;
  return key.split('/')[0] === userId;
}

function extensionOf(fileName: string): string {
  const match = /\.[a-zA-Z0-9]{1,10}$/.exec(fileName);
  return match ? match[0].toLowerCase() : '';
}
