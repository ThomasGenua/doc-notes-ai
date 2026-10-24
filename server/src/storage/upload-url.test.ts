import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * What a presigned upload signature is allowed to permit.
 *
 * This route has had two real bugs and, until now, no test. The first: it
 * signed `x-amz-server-side-encryption` and the client sent only
 * Content-Type, so every clinical upload was refused as
 * SignatureDoesNotMatch — a note saved without its audio and said nothing.
 * The second: it signed any content type at any size, so a session token
 * bought an unbounded write into the bucket that holds patient documents.
 *
 * Both are the same underlying shape. S3 authorises a presigned PUT without
 * consulting this server again, so whatever the signature permits is the
 * limit, and whatever the client fails to echo back is a refusal. That makes
 * two properties worth pinning: the signature must not permit more than
 * intended, and what the route tells the client to send must match what it
 * signed.
 *
 * No S3 and no network: getSignedUrl computes a signature locally, so the
 * signed headers and the query string can be read straight off the URL.
 * A database is needed only because authenticate() and the patient-ownership
 * check use one.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('presigned upload URLs', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let token = '';
  let db: typeof import('../db.js');
  const physicianId = randomUUID();

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    // Signing needs credentials but never uses them against anything; these
    // exist so the SDK does not refuse to sign in a test environment.
    process.env.AWS_ACCESS_KEY_ID ??= 'test-access-key';
    process.env.AWS_SECRET_ACCESS_KEY ??= 'test-secret-key';

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');

    const email = `upload-${physicianId}@test.local`;
    await db.withoutActor((tx) =>
      tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [
        physicianId,
        email,
      ]),
    );
    token = await issueAccessToken({ userId: physicianId, email });

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.withoutActor((tx) => tx.query(`DELETE FROM public.users WHERE id = $1`, [physicianId]));
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  const sign = (body: Record<string, unknown>) =>
    fetch(`${baseUrl}/storage/upload-url`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  const aDocument = { fileName: 'scan.pdf', contentType: 'application/pdf', contentLength: 1024 };

  it('signs an upload the app actually makes', async () => {
    const res = await sign(aDocument);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { url: string; key: string };
    assert.match(body.url, /^https?:\/\//);
    // The key is minted here, never taken from the client.
    assert.ok(body.key.startsWith(`${physicianId}/`), `key ${body.key} is outside the caller's prefix`);
    assert.ok(!body.key.includes('scan.pdf'), 'the client-supplied name became part of the key');
  });

  it('signs the length, so the declared size is binding rather than advisory', async () => {
    // The property that makes the size check real: content-length is part of
    // the signature, so S3 refuses a PUT whose body is a different size. If a
    // future SDK change stopped signing it, the cap below would silently
    // become a suggestion and this is what would notice.
    const { url } = (await (await sign(aDocument)).json()) as { url: string };
    const signedHeaders = new URL(url).searchParams.get('X-Amz-SignedHeaders') ?? '';
    assert.match(signedHeaders, /content-length/);
    assert.match(signedHeaders, /x-amz-server-side-encryption/);
  });

  it('tells the client every signed header it must echo, except the one it cannot set', async () => {
    // The first bug: signed and told-to-send diverged. Content-Length is the
    // deliberate exception — it is a forbidden header name in browsers, so
    // fetch sets it from the body and a returned copy would be dropped.
    const { url, headers } = (await (await sign(aDocument)).json()) as {
      url: string;
      headers: Record<string, string>;
    };
    const signedHeaders = (new URL(url).searchParams.get('X-Amz-SignedHeaders') ?? '').split(';');
    const told = new Set(Object.keys(headers).map((h) => h.toLowerCase()));

    for (const header of signedHeaders) {
      if (header === 'host' || header === 'content-length') continue;
      assert.ok(told.has(header), `signs ${header} but does not tell the client to send it`);
    }
    assert.ok(!told.has('content-length'), 'returned a header the browser will not let fetch set');
  });

  it('refuses a content type this bucket does not take', async () => {
    // The bucket holds documents, images and encounter audio. Anything else
    // parked here can later be handed out by a presigned GET.
    for (const contentType of ['text/html', 'application/x-msdownload', 'application/zip']) {
      const res = await sign({ ...aDocument, contentType });
      assert.equal(res.status, 415, `${contentType} was signed`);
    }
  });

  it('refuses an upload that will not say how large it is', async () => {
    // An unstated size is a signature with no size in it, which is the
    // unbounded write this route used to permit.
    for (const contentLength of [undefined, 0, -1, 1.5, 'big']) {
      const res = await sign({ ...aDocument, contentLength });
      assert.equal(res.status, 400, `contentLength ${String(contentLength)} was accepted`);
    }
  });

  it('refuses a document past the document ceiling', async () => {
    const res = await sign({ ...aDocument, contentLength: 26 * 1024 * 1024 });
    assert.equal(res.status, 413);
  });

  it('allows encounter audio past that ceiling, because a whole visit goes up in one PUT', async () => {
    // The recorder retains up to 45 MB and uploads it as a single object, so
    // one ceiling for everything would either refuse real audio or leave
    // documents unbounded.
    const res = await sign({
      fileName: 'encounter.wav',
      contentType: 'audio/wav',
      contentLength: 40 * 1024 * 1024,
    });
    assert.equal(res.status, 200);

    const tooBig = await sign({
      fileName: 'encounter.wav',
      contentType: 'audio/wav',
      contentLength: 65 * 1024 * 1024,
    });
    assert.equal(tooBig.status, 413);
  });

  it('refuses to file a document against a patient the caller does not own', async () => {
    const res = await sign({ ...aDocument, patientId: randomUUID() });
    assert.equal(res.status, 403);
  });

  it('refuses a session with no bearer token', async () => {
    const res = await fetch(`${baseUrl}/storage/upload-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(aDocument),
    });
    assert.equal(res.status, 401);
  });
});
