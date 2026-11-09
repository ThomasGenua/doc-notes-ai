import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Express, RequestHandler } from 'express';
import { config } from '../config.js';
import { clinicalEndpoint, clinicalObject } from '../storage/config.js';
import { CHECKSUM, CONTENT, probeStore, type ProbeStore, type StorageCheck } from './clinic-check.js';

// A diagnostic ticket is not an auth token. Bind it to the authenticated actor,
// purpose and expiry without putting an account identifier in it or its S3 key.
const TTL = 10 * 60_000;
function signature(actor: string, value: string): Buffer {
  return createHmac('sha256', config.JWT_SIGNING_KEY).update(`clinic-upload-v1\n${actor}\n${value}`).digest();
}
export function issueUploadTicket(actor: string, now = Date.now()): string {
  const value = `${randomUUID()}.${now + TTL}`;
  return `${value}.${signature(actor, value).toString('base64url')}`;
}
export function uploadKey(ticket: unknown, actor: string, now = Date.now()): string | null {
  if (typeof ticket !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.\d{13}\.[A-Za-z0-9_-]{43}$/.test(ticket)) return null;
  const [id, expiry, mac] = ticket.split('.') as [string, string, string];
  if (Number(expiry) <= now || Number(expiry) > now + TTL) return null;
  const bytes = Buffer.from(mac, 'base64url');
  if (bytes.length !== 32 || bytes.toString('base64url') !== mac || !timingSafeEqual(bytes, signature(actor, `${id}.${expiry}`))) return null;
  return `gptdoc-diagnostics/browser/${id}.txt`;
}

export async function signDiagnosticUpload(key: string): Promise<string> {
  const endpoint = clinicalEndpoint();
  const s3 = new S3Client({ region: process.env.AWS_REGION ?? 'ca-central-1', maxAttempts: 1,
    ...(endpoint ? { endpoint, forcePathStyle: true } : {}) });
  try {
    return await getSignedUrl(s3, new PutObjectCommand({ ...clinicalObject(key), ContentType: 'text/plain',
      ContentLength: CONTENT.length, ChecksumSHA256: CHECKSUM, ServerSideEncryption: 'AES256', IfNoneMatch: '*' }),
    // Keep the checksum in the signed request headers, as for recordings. Some
    // S3-compatible stores accept the query-hoisted value without retaining a
    // checksum that HEAD can verify.
    { expiresIn: 45, unhoistableHeaders: new Set(['x-amz-checksum-sha256']) });
  } finally { s3.destroy(); }
}

export async function finishDiagnosticUpload(key: string, store: ProbeStore): Promise<StorageCheck> {
  let result: StorageCheck = 'verify_failed';
  try {
    const object = await store.inspect(key);
    if (object.bytes === CONTENT.length && object.checksum === CHECKSUM && object.encrypted) result = 'passed';
  } catch { /* Fixed status only; a failed upload must still attempt cleanup. */ }
  finally { try { await store.remove(key); } catch { result = 'cleanup_failed'; } }
  return result;
}

export function clinicUploadRoutes(app: Express, authenticate: RequestHandler, startLimit: RequestHandler,
  finishLimit: RequestHandler, dependencies = { sign: signDiagnosticUpload, store: probeStore }): void {
  app.post('/scribe/clinic-upload/start', authenticate, startLimit, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!req.body || Array.isArray(req.body) || typeof req.body !== 'object' || Object.keys(req.body).length) {
      res.status(400).json({ error: 'This check accepts only an empty object.' }); return;
    }
    try {
      const ticket = issueUploadTicket(req.actor.userId);
      const url = await dependencies.sign(uploadKey(ticket, req.actor.userId)!);
      res.json({ schemaVersion: 1, ticket, url });
    } catch { res.status(503).json({ error: 'Browser upload check unavailable.' }); }
  });
  app.post('/scribe/clinic-upload/complete', authenticate, finishLimit, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const key = req.body && !Array.isArray(req.body) && Object.keys(req.body).length === 1
      ? uploadKey(req.body.ticket, req.actor.userId) : null;
    if (!key) { res.status(400).json({ error: 'Invalid or expired check.' }); return; }
    try { res.json({ schemaVersion: 1, storage: await finishDiagnosticUpload(key, dependencies.store()) }); }
    catch { res.status(503).json({ error: 'Browser upload check unavailable.' }); }
  });
}
