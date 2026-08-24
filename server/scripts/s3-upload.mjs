#!/usr/bin/env node
import { createReadStream, statSync } from 'node:fs';
import { basename } from 'node:path';
import { createHash } from 'node:crypto';
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const [file, destination] = process.argv.slice(2);
if (!file || !destination?.startsWith('s3://')) {
  console.error('usage: s3-upload.mjs <file> s3://bucket/prefix');
  process.exit(2);
}

const withoutScheme = destination.slice('s3://'.length);
const slash = withoutScheme.indexOf('/');
const bucket = slash === -1 ? withoutScheme : withoutScheme.slice(0, slash);
const prefix = slash === -1 ? '' : withoutScheme.slice(slash + 1).replace(/\/+$/, '');
const key = prefix ? `${prefix}/${basename(file)}` : basename(file);
if (!bucket || !key) {
  console.error('s3-upload: destination must contain a bucket');
  process.exit(2);
}

const client = new S3Client({});
const size = statSync(file).size;
const expectedOwner = process.env.BACKUP_S3_EXPECTED_BUCKET_OWNER || undefined;
const hash = createHash('sha256');
for await (const chunk of createReadStream(file)) hash.update(chunk);
const checksum = hash.digest('base64');
await client.send(new PutObjectCommand({
  Bucket: bucket,
  Key: key,
  ExpectedBucketOwner: expectedOwner,
  Body: createReadStream(file),
  ContentLength: size,
  ChecksumSHA256: checksum,
  ContentType: 'application/octet-stream',
  Metadata: {
    encrypted: file.endsWith('.age') ? 'age' : 'none',
    application: 'gptdoc',
  },
}));

const head = await client.send(new HeadObjectCommand({
  Bucket: bucket,
  Key: key,
  ExpectedBucketOwner: expectedOwner,
  ChecksumMode: 'ENABLED',
}));
if (head.ContentLength !== size) {
  throw new Error(`uploaded size ${head.ContentLength ?? 'unknown'} does not match local size ${size}`);
}
if (head.ChecksumSHA256 !== checksum) {
  throw new Error('S3 SHA-256 checksum does not match the encrypted local backup');
}

if (process.env.BACKUP_REQUIRE_OBJECT_LOCK === 'true') {
  if (!head.ObjectLockMode && !head.ObjectLockRetainUntilDate && !head.ObjectLockLegalHoldStatus) {
    throw new Error(
      'uploaded object has no object-lock retention; configure default Object Lock on the bucket',
    );
  }
}

console.log(`s3://${bucket}/${key}`);
