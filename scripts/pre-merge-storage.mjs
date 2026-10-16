import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// Only a newly created, run-owned bucket on an explicitly selected local service.
try {
  const [, , action, checkout, bucket] = process.argv;
  const endpoint = new URL(process.env.CHECK_STORAGE_ENDPOINT ?? '');
  if (!['create', 'qualify', 'remove'].includes(action)
    || !/^gptdoc-check-[a-f0-9]{16}$/.test(bucket ?? '')
    || endpoint.protocol !== 'http:'
    || !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
    || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== '/'
    || !process.env.CHECK_STORAGE_ACCESS_KEY || !process.env.CHECK_STORAGE_SECRET_KEY) {
    throw new Error('Invalid disposable storage configuration');
  }
  const require = createRequire(resolve(checkout, 'server', 'package.json'));
  const s3 = require('@aws-sdk/client-s3');
  const client = new s3.S3Client({
    endpoint: endpoint.origin, region: 'ca-central-1', forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.CHECK_STORAGE_ACCESS_KEY,
      secretAccessKey: process.env.CHECK_STORAGE_SECRET_KEY,
    },
    maxAttempts: 1,
  });
  const send = command => client.send(command, { abortSignal: AbortSignal.timeout(30_000) });
  try {
    if (action === 'create') {
      // A collision is a failure, not permission to claim or empty an old bucket.
      let absent = false;
      try {
        await send(new s3.HeadBucketCommand({ Bucket: bucket }));
      } catch (error) {
        if (error?.$metadata?.httpStatusCode === 404) absent = true;
        else throw error;
      }
      if (!absent) throw new Error('Bucket already exists');
      await send(new s3.CreateBucketCommand({ Bucket: bucket }));
    } else if (action === 'remove') {
      let emptied = false;
      for (let pageNumber = 0; pageNumber < 256; pageNumber++) {
        const page = await send(new s3.ListObjectsV2Command({ Bucket: bucket }));
        const objects = (page.Contents ?? []).map(row => ({ Key: row.Key }));
        if (!objects.length) { emptied = true; break; }
        const deleted = await send(new s3.DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects } }));
        if (deleted.Errors?.length) throw new Error('Object cleanup failed');
      }
      if (!emptied) throw new Error('Object cleanup exceeded its bound');
      await send(new s3.DeleteBucketCommand({ Bucket: bucket }));
    } else {
      const key = 'qualification-smoke.txt', body = 'synthetic local storage check';
      await send(new s3.PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ServerSideEncryption: 'AES256' }));
      const head = await send(new s3.HeadObjectCommand({ Bucket: bucket, Key: key }));
      const read = await send(new s3.GetObjectCommand({ Bucket: bucket, Key: key }));
      if (head.ServerSideEncryption !== 'AES256' || await read.Body?.transformToString() !== body) {
        throw new Error('Encrypted readback failed');
      }
      const url = `${endpoint.origin}/${bucket}/${key}`;
      const anonymous = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
      await anonymous.body?.cancel();
      if (anonymous.status !== 403) throw new Error('Object is not private');
      const preflight = await fetch(url, {
        method: 'OPTIONS', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: {
          Origin: 'http://localhost:4173', 'Access-Control-Request-Method': 'PUT',
          'Access-Control-Request-Headers': 'content-type,x-amz-server-side-encryption',
        },
      });
      await preflight.body?.cancel();
      if (!preflight.ok || preflight.headers.get('access-control-allow-origin') !== 'http://localhost:4173') {
        throw new Error('Browser preflight failed');
      }
      await send(new s3.DeleteObjectCommand({ Bucket: bucket, Key: key }));
    }
  } finally {
    client.destroy();
  }
} catch {
  console.error('Disposable local object-storage operation failed. No production storage is permitted.');
  process.exitCode = 1;
}
