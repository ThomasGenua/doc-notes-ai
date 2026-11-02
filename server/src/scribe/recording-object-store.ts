import { S3Client, PutObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { clinicalEndpoint, clinicalObject } from '../storage/config.js';

export const RECORDING_UPLOAD_TTL = 300;
export interface RecordingObject {
  object_key: string;
  byte_size: number;
  sha256: string;
  signed_until: Date;
}
export interface RecordingObjectStore {
  sign(row: RecordingObject): Promise<{ url: string; headers: Record<string, string> }>;
  inspect(key: string): Promise<{ bytes: number; checksum: string; encrypted: boolean } | null>;
  remove(key: string): Promise<void>;
}
const endpoint = clinicalEndpoint();
const s3 = new S3Client({ region: process.env.AWS_REGION ?? 'ca-central-1', maxAttempts: 1,
  requestHandler: { connectionTimeout: 5000, requestTimeout: 15000 },
  ...(endpoint ? { endpoint, forcePathStyle: true } : {}) });

/** Only S3-validated whole-object checksums establish completion; metadata alone does not. */
export const recordingObjectStore: RecordingObjectStore = {
  async sign(row) {
    const checksum = Buffer.from(row.sha256, 'hex').toString('base64');
    const headers = { 'Content-Type': 'audio/wav', 'x-amz-server-side-encryption': 'AES256', 'x-amz-checksum-sha256': checksum, 'If-None-Match': '*' };
    const url = await getSignedUrl(s3, new PutObjectCommand({
      ...clinicalObject(row.object_key), ContentType: 'audio/wav', ContentLength: row.byte_size,
      ServerSideEncryption: 'AES256', ChecksumSHA256: checksum, IfNoneMatch: '*',
    }), { expiresIn: RECORDING_UPLOAD_TTL,
      signingDate: new Date(row.signed_until.getTime() - RECORDING_UPLOAD_TTL * 1000),
      unhoistableHeaders: new Set(['x-amz-checksum-sha256']) });
    return { url, headers };
  },
  async inspect(key) {
    try {
      const result = await s3.send(new HeadObjectCommand({ ...clinicalObject(key), ChecksumMode: 'ENABLED' }));
      return { bytes: result.ContentLength ?? -1, checksum: result.ChecksumSHA256 ?? '', encrypted: result.ServerSideEncryption === 'AES256' };
    } catch (error) {
      // A 403 is NOT evidence of absence. Preserve the reservation on every
      // permission, network or provider failure so an operator can recover it.
      if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
      throw error;
    }
  },
  async remove(key) {
    // Delete the actual current version, not just a delete marker. The ledger
    // remains until the final signed PUT has expired, then this is repeated.
    try {
      const head = await s3.send(new HeadObjectCommand(clinicalObject(key)));
      await s3.send(new DeleteObjectCommand({ ...clinicalObject(key), ...(head.VersionId ? { VersionId: head.VersionId } : {}) }));
    } catch (error) {
      if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 404) throw error;
    }
  },
};
