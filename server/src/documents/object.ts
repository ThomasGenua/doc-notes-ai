import { GetObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { clinicalEndpoint, clinicalObject } from '../storage/config.js';
import { ownsKey } from '../storage/ownsKey.js';
import { DocumentTextError, MAX_DOCUMENT_BYTES } from './extract.js';

const endpoint = clinicalEndpoint();
const s3 = new S3Client({ region: process.env.AWS_REGION ?? 'ca-central-1', ...(endpoint ? { endpoint, forcePathStyle: true } : {}) });

export async function sourceIdentity(key: string, physicianId: string): Promise<string> {
  if (!ownsKey(key, physicianId)) throw new DocumentTextError(404, 'Document original not found.');
  try {
    const object = await s3.send(new HeadObjectCommand(clinicalObject(key)), { abortSignal: AbortSignal.timeout(10_000) });
    if (!object.ContentLength || object.ContentLength > MAX_DOCUMENT_BYTES) throw new DocumentTextError(413, 'Document extraction accepts files up to 10 MB.');
    if (!object.ETag) throw new DocumentTextError(422, 'The document store did not provide a stable source identity.');
    return object.ETag;
  } catch (error) {
    if (error instanceof DocumentTextError) throw error;
    throw new DocumentTextError(422, 'The document original could not be verified.');
  }
}

export async function readOriginal(key: string, physicianId: string, etag: string): Promise<Buffer> {
  if (!ownsKey(key, physicianId)) throw new DocumentTextError(404, 'Document original not found.');
  try {
    const object = await s3.send(new GetObjectCommand({ ...clinicalObject(key), IfMatch: etag }), { abortSignal: AbortSignal.timeout(15_000) });
    if (!object.Body || !object.ContentLength || object.ContentLength > MAX_DOCUMENT_BYTES || object.ETag !== etag) throw new Error('limit or identity');
    const chunks: Buffer[] = [];
    let size = 0;
    // Bound the bytes actually received too: never trust a header alone.
    for await (const part of object.Body as AsyncIterable<Uint8Array>) {
      size += part.byteLength;
      if (size > MAX_DOCUMENT_BYTES) throw new Error('limit');
      chunks.push(Buffer.from(part));
    }
    if (size !== object.ContentLength) throw new Error('length');
    return Buffer.concat(chunks);
  } catch {
    throw new DocumentTextError(422, 'The original could not be read or changed during extraction.');
  }
}
