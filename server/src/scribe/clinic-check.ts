import { randomUUID, createHash } from 'node:crypto';
import { S3Client, PutObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import type { Express, RequestHandler } from 'express';
import { clinicalEndpoint, clinicalObject } from '../storage/config.js';

export const CONTENT = Buffer.from('GPTDoc synthetic storage connectivity check. No clinical data.');
export const CHECKSUM = createHash('sha256').update(CONTENT).digest('base64');
export type StorageCheck = 'passed' | 'not_configured' | 'write_failed' | 'verify_failed' | 'cleanup_failed';
export interface ProbeStore {
  put(key: string): Promise<void>;
  inspect(key: string): Promise<{ bytes: number; checksum: string; encrypted: boolean }>;
  remove(key: string): Promise<void>;
}

/** Fixed synthetic bytes only. The caller cannot choose a destination or key.
 * These are server-side permissions, NOT a browser CORS or clinical-readiness test. */
export async function checkStorage(store: ProbeStore): Promise<StorageCheck> {
  const key = `gptdoc-diagnostics/${randomUUID()}.txt`;
  let outcome: StorageCheck = 'write_failed';
  try {
    await store.put(key);
    outcome = 'verify_failed';
    const result = await store.inspect(key);
    if (result.bytes === CONTENT.length && result.checksum === CHECKSUM && result.encrypted) outcome = 'passed';
  } catch { /* No provider errors, names, keys, URLs or credentials in responses. */ }
  finally {
    // Even a lost PUT acknowledgement can have created the object.
    try { await store.remove(key); } catch { outcome = 'cleanup_failed'; }
  }
  return outcome;
}

export function probeStore(): ProbeStore {
  const endpoint = clinicalEndpoint();
  // Fail configuration before a request; defaults still support isolated MinIO.
  clinicalObject('gptdoc-diagnostics/config-check');
  const s3 = new S3Client({ region: process.env.AWS_REGION ?? 'ca-central-1', maxAttempts: 1,
    requestHandler: { connectionTimeout: 2000, requestTimeout: 3000 },
    ...(endpoint ? { endpoint, forcePathStyle: true } : {}) });
  const send = <T extends PutObjectCommand | HeadObjectCommand | DeleteObjectCommand>(command: T) =>
    s3.send(command, { abortSignal: AbortSignal.timeout(4000) });
  return {
    async put(key) {
      await send(new PutObjectCommand({ ...clinicalObject(key), Body: CONTENT, ContentLength: CONTENT.length,
        ContentType: 'text/plain', ServerSideEncryption: 'AES256', ChecksumSHA256: CHECKSUM, IfNoneMatch: '*' }));
    },
    async inspect(key) {
      const result = await s3.send(new HeadObjectCommand({ ...clinicalObject(key), ChecksumMode: 'ENABLED' }), { abortSignal: AbortSignal.timeout(4000) });
      return { bytes: result.ContentLength ?? -1, checksum: result.ChecksumSHA256 ?? '', encrypted: result.ServerSideEncryption === 'AES256' };
    },
    async remove(key) {
      try {
        const head = await s3.send(new HeadObjectCommand(clinicalObject(key)), { abortSignal: AbortSignal.timeout(4000) });
        await send(new DeleteObjectCommand({ ...clinicalObject(key), ...(head.VersionId ? { VersionId: head.VersionId } : {}) }));
      } catch (error) {
        if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 404) throw error;
      } finally { s3.destroy(); }
    },
  };
}

export function clinicCheckRoutes(app: Express, authenticate: RequestHandler, rateLimit: RequestHandler, makeStore = probeStore): void {
  app.post('/scribe/clinic-check', authenticate, rateLimit, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!req.body || Array.isArray(req.body) || typeof req.body !== 'object' || Object.keys(req.body).length) {
      res.status(400).json({ error: 'This check accepts only an empty object.' }); return;
    }
    let storage: StorageCheck;
    try { storage = await checkStorage(makeStore()); } catch { storage = 'not_configured'; }
    res.json({ schemaVersion: 1, storage });
  });
}
