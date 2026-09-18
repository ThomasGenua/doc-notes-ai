import { Router, type Express } from 'express';
import { authenticate, requirePaidSubscription } from '../middleware.js';
import { randomUUID } from 'node:crypto';
import { S3Client, DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { withActor } from '../db.js';
import { clinicalEndpoint, clinicalObject } from './config.js';

const REGION = process.env.AWS_REGION ?? 'ca-central-1';
const URL_TTL_SECONDS = 300;

// `endpoint` is unset in production, where this is AWS. Path-style addressing
// travels with it: S3 puts the bucket in the hostname, and a single-host test
// server cannot answer for `patient-documents.localhost`.
const endpoint = clinicalEndpoint();
const s3 = new S3Client(
  endpoint ? { region: REGION, endpoint, forcePathStyle: true } : { region: REGION },
);

/**
 * Replaces previous hosted database platform Storage. Objects are never proxied through this server —
 * it issues short-lived pre-signed URLs and the browser talks to S3 directly.
 *
 * The path convention from the previous hosted database platform bucket is preserved: the first segment
 * is the owning physician's id. Keeping it means existing rows in
 * patient_documents still resolve after the migration, and it gives a second,
 * structural check — a key that does not begin with the caller's id is refused
 * regardless of what the database says.
 *
 * The bucket must be private, in a Canadian region, and encrypted at rest. The
 * privacy policy commits to ca-central-1 for Canadian customer data.
 */
export function storageRoutes(app: Express): void {
  const router = Router();

  router.post('/storage/upload-url', authenticate, requirePaidSubscription, async (request, response) => {
    const { fileName, contentType, patientId } = (request.body ?? {}) as {
      fileName?: string;
      contentType?: string;
      patientId?: string;
    };

    if (!fileName || !contentType) {
      return void response.status(400).json({ error: 'fileName and contentType are required' });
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
      if (!owns) return void response.status(403).json({ error: 'Unknown patient' });
    }

    // Client-supplied names are never used as keys — they carry traversal
    // sequences, unicode confusables and, in this domain, patient names.
    const key = `${request.actor.userId}/${randomUUID()}${extensionOf(fileName)}`;

    // Encryption at rest for clinical objects, asked for at sign time. It is
    // named here rather than inline because the browser has to send it back:
    // SigV4 hoists most x-amz-* values into the query string but not this one,
    // so it lands in SignedHeaders and a PUT without it is
    // SignatureDoesNotMatch.
    const encryption = 'AES256';

    const url = await getSignedUrl(
      s3,
      new PutObjectCommand({
        ...clinicalObject(key),
        ContentType: contentType,
        ServerSideEncryption: encryption,
      }),
      { expiresIn: URL_TTL_SECONDS },
    );

    // The headers the client must send, returned rather than left for it to
    // guess. It guessed wrong: it sent Content-Type alone, every clinical
    // upload was refused, and nothing noticed because no test had ever put an
    // object through this route. Deriving them here means a future change to
    // what is signed cannot silently diverge from what is sent.
    return void response.json({
      url,
      key,
      expiresIn: URL_TTL_SECONDS,
      headers: {
        'Content-Type': contentType,
        'x-amz-server-side-encryption': encryption,
      },
    });
  });

  router.post('/storage/download-url', authenticate, requirePaidSubscription, async (request, response) => {
    const { key } = (request.body ?? {}) as { key?: string };
    if (!key) return void response.status(400).json({ error: 'key is required' });

    if (!ownsKey(key, request.actor.userId)) {
      return void response.status(403).json({ error: 'Not your document' });
    }

    const url = await getSignedUrl(s3, new GetObjectCommand(clinicalObject(key)), {
      expiresIn: URL_TTL_SECONDS,
    });

    return void response.json({ url, expiresIn: URL_TTL_SECONDS });
  });

  router.delete('/storage/object', authenticate, requirePaidSubscription, async (request, response) => {
    const { key } = (request.query ?? {}) as { key?: string };
    if (!key) return void response.status(400).json({ error: 'key is required' });

    if (!ownsKey(key, request.actor.userId)) {
      return void response.status(403).json({ error: 'Not your document' });
    }

    await s3.send(new DeleteObjectCommand(clinicalObject(key)));
    response.status(204).end();
  });

  app.use(router);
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
