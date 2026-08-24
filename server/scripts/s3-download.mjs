#!/usr/bin/env node
import { createWriteStream, chmodSync, statSync, unlinkSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

const [source, destination] = process.argv.slice(2);
if (!source?.startsWith('s3://') || !destination) {
  console.error('usage: s3-download.mjs s3://bucket/key <destination>');
  process.exit(2);
}

const withoutScheme = source.slice('s3://'.length);
const slash = withoutScheme.indexOf('/');
const bucket = slash === -1 ? withoutScheme : withoutScheme.slice(0, slash);
const key = slash === -1 ? '' : withoutScheme.slice(slash + 1);
if (!bucket || !key) {
  console.error('s3-download: source must include bucket and object key');
  process.exit(2);
}

const client = new S3Client({});
try {
  const result = await client.send(new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ExpectedBucketOwner: process.env.BACKUP_S3_EXPECTED_BUCKET_OWNER || undefined,
    ChecksumMode: 'ENABLED',
  }));
  if (!result.Body) throw new Error('S3 returned no object body');
  await pipeline(result.Body, createWriteStream(destination, { mode: 0o600 }));
  chmodSync(destination, 0o600);
  if (result.ContentLength !== undefined && statSync(destination).size !== result.ContentLength) {
    throw new Error('downloaded size does not match S3 Content-Length');
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(destination)) hash.update(chunk);
  if (result.ChecksumSHA256 !== hash.digest('base64')) {
    throw new Error('downloaded SHA-256 checksum does not match S3');
  }
} catch (error) {
  try { unlinkSync(destination); } catch {}
  throw error;
}

console.log(destination);
