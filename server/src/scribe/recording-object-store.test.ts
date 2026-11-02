import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RecordingObjectStore } from './recording-object-store.js';

describe('recording S3 adapter (local protocol fixture, no AWS)', () => {
  let store: RecordingObjectStore;
  let status = 200;
  const requests: { method: string; url: string; checksumMode: unknown }[] = [];
  const checksum = Buffer.from('a'.repeat(64), 'hex').toString('base64');
  const server = createServer((req, res) => {
    requests.push({ method: req.method!, url: req.url!, checksumMode: req.headers['x-amz-checksum-mode'] });
    res.statusCode = status;
    if (status === 200 && req.method === 'HEAD') {
      res.setHeader('Content-Length', '32044');
      res.setHeader('x-amz-checksum-sha256', checksum);
      res.setHeader('x-amz-server-side-encryption', 'AES256');
      res.setHeader('x-amz-version-id', 'synthetic-version');
    }
    res.end();
  });
  before(async () => {
    process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1/unused';
    process.env.JWT_SIGNING_KEY ??= 'synthetic-storage-test-signing-key-not-production';
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    process.env.S3_ENDPOINT = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.S3_BUCKET = 'synthetic-recording-test';
    process.env.AWS_ACCESS_KEY_ID = 'synthetic-key';
    process.env.AWS_SECRET_ACCESS_KEY = 'synthetic-secret';
    ({ recordingObjectStore: store } = await import('./recording-object-store.js'));
  });
  after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  it('binds the exact size, checksum, create-only condition and persisted expiry', async () => {
    const until = new Date('2026-11-02T12:05:00Z');
    const signed = await store.sign({ object_key: 'owner/recordings/recording/upload.wav', byte_size: 32044, sha256: 'a'.repeat(64), signed_until: until });
    const params = new URL(signed.url).searchParams;
    assert.equal(params.get('X-Amz-Date'), '20261102T120000Z');
    assert.equal(params.get('X-Amz-Expires'), '300');
    const headers = params.get('X-Amz-SignedHeaders')!.split(';');
    for (const required of ['content-length', 'if-none-match', 'x-amz-checksum-sha256']) assert.ok(headers.includes(required), required);
    assert.equal(signed.headers['If-None-Match'], '*');
    assert.equal(signed.headers['x-amz-checksum-sha256'], checksum);
    assert.equal(signed.headers['x-amz-server-side-encryption'], 'AES256');
    assert.equal(requests.length, 0, 'signing makes no network request');
  });
  it('requests the stored checksum, never substitutes user metadata', async () => {
    assert.deepEqual(await store.inspect('synthetic.wav'), { bytes: 32044, checksum, encrypted: true });
    assert.equal(requests.at(-1)!.checksumMode, 'ENABLED');
  });
  it('deletes the current version rather than leaving it behind a marker', async () => {
    await store.remove('synthetic.wav');
    assert.equal(requests.at(-1)!.method, 'DELETE');
    assert.equal(new URL(requests.at(-1)!.url, 'http://local').searchParams.get('versionId'), 'synthetic-version');
  });
  it('treats only 404 as absence and propagates permission or storage failures', async () => {
    status = 404;
    assert.equal(await store.inspect('synthetic.wav'), null);
    await store.remove('synthetic.wav');
    for (const code of [403, 500]) {
      status = code;
      await assert.rejects(store.inspect('synthetic.wav'));
      await assert.rejects(store.remove('synthetic.wav'));
    }
    status = 200;
  });
});
