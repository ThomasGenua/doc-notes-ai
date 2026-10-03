import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';

describe('document review HTTP + real object-store identity', { skip: process.env.RUN_STORAGE_INTEGRATION_TESTS !== 'true' || !process.env.DATABASE_URL }, () => {
  let db: typeof import('../db.js');
  let app: Server, base: string, token: string, otherToken: string, etag: string;
  const actor = { userId: randomUUID(), email: `document-${randomUUID()}@test.local` };
  const other = { userId: randomUUID(), email: `document-${randomUUID()}@test.local` };
  const patient = randomUUID(), wrongPatient = randomUUID(), documentId = randomUUID();
  const key = `${actor.userId}/${randomUUID()}.pdf`;
  const s3 = new S3Client({ region: 'ca-central-1', endpoint: process.env.S3_ENDPOINT!, forcePathStyle: true });
  const bucket = process.env.S3_BUCKET ?? 'patient-documents';
  before(async () => {
    db = await import('../db.js');
    const uploaded = await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: Buffer.from('%PDF-synthetic version A'), ContentType: 'application/pdf', ServerSideEncryption: 'AES256' }));
    etag = uploaded.ETag!; assert.ok(etag);
    await db.withoutActor(async tx => {
      for (const user of [actor, other]) await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [user.userId, user.email]);
      for (const id of [patient, wrongPatient]) await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Extraction')", [id, actor.userId]);
      await tx.query(`INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size)
        VALUES($1,$2,$3,'Synthetic Extraction','synthetic.pdf',$4,'application/pdf',24)`, [documentId, actor.userId, patient, key]);
    });
    const { issueAccessToken } = await import('../auth/tokens.js'); const { buildApp } = await import('../app.js');
    token = await issueAccessToken(actor); otherToken = await issueAccessToken(other);
    app = createServer(buildApp()); await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
  });
  after(async () => {
    if (app) await new Promise<void>(resolve => app.close(() => resolve()));
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); s3.destroy();
    if (db) {
      await db.withoutActor(async tx => { await tx.query("SET LOCAL app.allow_destructive_purge='on'"); await tx.query('DELETE FROM public.patients WHERE physician_id=ANY($1::uuid[])', [[actor.userId, other.userId]]); await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[actor.userId, other.userId]]); });
      await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
    }
  });
  const call = (action: string, body: Record<string, unknown> = {}, auth = token) => fetch(`${base}/clinical/document-text/${action}`, {
    method: 'POST', headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ patientId: patient, documentId, ...body }),
  });
  const seed = async () => db.withActor(actor, async tx => {
    await tx.query("SELECT set_config('app.document_text_write','on',true)");
    return (await tx.query(`INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages)
      VALUES($1,$2,$3,$4,$5,'en','draft',$6::jsonb)
      ON CONFLICT(document_id) DO UPDATE SET state='draft',reviewed_at=NULL,version=document_text_reviews.version+1,pages=EXCLUDED.pages RETURNING *`,
    [documentId, actor.userId, patient, key, etag, JSON.stringify([{ page: 1, method: 'ocr', text: 'Synthetic raw dose 50 mg daily.' }])])).rows[0];
  });
  it('protects the route and original path for foreign clinician/chart and excludes generic resource access', async () => {
    assert.equal((await call('get', {}, otherToken)).status, 404);
    assert.equal((await call('get', { patientId: wrongPatient })).status, 404);
    assert.equal((await fetch(`${base}/data/document_text_reviews`, { headers: { Authorization: `Bearer ${token}` } })).status, 403);
    const response = await call('get'); assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json() as { originalPath: string; review: unknown };
    assert.equal(body.originalPath, key); assert.equal(body.review, null);
  });
  it('saves corrections as a draft, requires page acknowledgement and refuses stale approval', async () => {
    const row = await seed();
    const pages = [{ page: 1, included: true, reviewed: false, text: 'Synthetic corrected dose 5 mg daily.' }];
    assert.equal((await call('save', { version: row.version, pages })).status, 400);
    assert.equal((await call('approve', { reviewId: 'invalid', version: row.version, pages })).status, 400);
    assert.equal((await call('discard', { version: row.version })).status, 400);
    const saved = await call('save', { reviewId: row.id, version: row.version, pages }); assert.equal(saved.status, 200);
    const result = await saved.json() as { review: { id: string; version: number; state: string; pages: Array<{ text: string; reviewedText: string }> } };
    assert.equal(result.review.state, 'draft'); assert.equal(result.review.pages[0]!.text, 'Synthetic raw dose 50 mg daily.');
    assert.equal(result.review.pages[0]!.reviewedText, pages[0]!.text);
    assert.equal((await call('approve', { reviewId: row.id, version: row.version, pages: [{ ...pages[0], reviewed: true }] })).status, 409);
    assert.equal((await call('approve', { reviewId: result.review.id, version: result.review.version, pages })).status, 400);
    const approved = await call('approve', { reviewId: result.review.id, version: result.review.version, pages: [{ ...pages[0], reviewed: true }] }); assert.equal(approved.status, 200);
    assert.equal((await approved.json() as { review: { state: string } }).review.state, 'approved');
    const { resolveSources } = await import('../forms/sources.js');
    const source = await db.withActor(actor, tx => resolveSources(tx, patient, [{ id: documentId, kind: 'document' }], actor.userId));
    assert.match(source.sources[0]!.content, /Page 1; OCR; clinician reviewed/);
    assert.match(source.sources[0]!.content, /corrected dose 5 mg daily/); assert.doesNotMatch(source.sources[0]!.content, /50 mg/);
    // Explicit owner filters hold even through a privileged/no-RLS executor.
    const foreign = await db.withoutActor(tx => resolveSources(tx, patient, [{ id: documentId, kind: 'document' }], other.userId));
    assert.equal(foreign.error?.status, 404);
  });
  it('detects same-size object replacement and does not reuse previously approved text', async () => {
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: Buffer.from('%PDF-synthetic version B'), ContentType: 'application/pdf', ServerSideEncryption: 'AES256' }));
    const response = await call('get'); const body = await response.json() as { sourceChanged: boolean; review: { id: string; version: number } };
    assert.equal(body.sourceChanged, true);
    assert.equal((await call('save', { reviewId: body.review.id, version: body.review.version, pages: [{ page: 1, reviewed: true, included: true, text: 'Synthetic corrected dose 5 mg daily.' }] })).status, 409);
    const { readOriginal } = await import('./object.js'); await assert.rejects(readOriginal(key, actor.userId, etag), { status: 422 });
    const { resolveSources } = await import('../forms/sources.js');
    const source = await db.withActor(actor, tx => resolveSources(tx, patient, [{ id: documentId, kind: 'document' }], actor.userId));
    assert.equal(source.sources[0]!.content, ''); assert.match(source.sources[0]!.unreadableReason!, /original changed/);
  });
  it('refuses old review identities after discard, replacement and same-version re-extraction', async () => {
    const replacementDocument = randomUUID(), replacementKey = `${actor.userId}/${randomUUID()}.pdf`;
    const firstText = 'Synthetic original A: test tablet 5 mg daily.';
    const nextText = 'Synthetic original B: test tablet 8 mg daily.';
    const upload = async (text: string) => (await s3.send(new PutObjectCommand({
      Bucket: bucket, Key: replacementKey, Body: Buffer.from(`%PDF-${text}`), ContentType: 'application/pdf', ServerSideEncryption: 'AES256',
    }))).ETag!;
    // Model the exact persisted result of a completed local extraction (a new
    // row advances from extracting v1 to draft v2). Native parser behavior has
    // independent Poppler/Tesseract qualification; this test exercises real
    // object identities, authenticated HTTP mutations and non-bypass RLS.
    const completedExtraction = async (sourceEtag: string, text: string) => db.withActor(actor, async tx => {
      await tx.query("SELECT set_config('app.document_text_write','on',true)");
      const row = (await tx.query<{ id: string; version: number }>(`INSERT INTO public.document_text_reviews
        (document_id,physician_id,patient_id,source_path,source_etag,language,state)
        VALUES($1,$2,$3,$4,$5,'en','extracting') RETURNING id,version`,
      [replacementDocument, actor.userId, patient, replacementKey, sourceEtag])).rows[0]!;
      return (await tx.query<{ id: string; version: number; pages: Array<{ page: number; method: string; text: string }> }>(
        `UPDATE public.document_text_reviews SET pages=$2::jsonb,state='draft',version=version+1 WHERE id=$1 RETURNING id,version,pages`,
        [row.id, JSON.stringify([{ page: 1, method: 'embedded', text }])])).rows[0]!;
    });
    const mutate = (action: string, body: Record<string, unknown>) => call(action, { documentId: replacementDocument, ...body });
    try {
      const firstEtag = await upload(firstText);
      await db.withActor(actor, tx => tx.query(`INSERT INTO public.patient_documents
        (id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size)
        VALUES($1,$2,$3,'Synthetic Extraction','aba.pdf',$4,'application/pdf',$5)`,
      [replacementDocument, actor.userId, patient, replacementKey, Buffer.byteLength(`%PDF-${firstText}`)]));
      const old = await completedExtraction(firstEtag, firstText);
      assert.equal(old.version, 2);
      assert.equal((await mutate('discard', { reviewId: old.id, version: old.version })).status, 200);
      const nextEtag = await upload(nextText); assert.notEqual(nextEtag, firstEtag);
      const current = await completedExtraction(nextEtag, nextText);
      assert.equal(current.version, old.version); assert.notEqual(current.id, old.id);
      const stalePages = [{ page: 1, included: true, reviewed: true, text: firstText }];
      for (const action of ['save', 'approve', 'discard']) {
        assert.equal((await mutate(action, { reviewId: old.id, version: old.version, pages: stalePages })).status, 409, action);
      }
      const loaded = await mutate('get', {}); assert.equal(loaded.status, 200);
      const result = await loaded.json() as { sourceChanged: boolean; review: { id: string; version: number; state: string; pages: unknown[] } };
      assert.equal(result.sourceChanged, false); assert.equal(result.review.id, current.id);
      assert.equal(result.review.version, 2); assert.equal(result.review.state, 'draft');
      assert.deepEqual(result.review.pages, [{ page: 1, method: 'embedded', text: nextText }]);
      const accepted = await mutate('approve', { reviewId: current.id, version: current.version,
        pages: [{ page: 1, included: true, reviewed: true, text: nextText }] });
      assert.equal(accepted.status, 200);
      const approved = await accepted.json() as { review: { pages: Array<{ text: string; reviewedText: string }> } };
      assert.equal(approved.review.pages[0]!.text, nextText); assert.equal(approved.review.pages[0]!.reviewedText, nextText);
    } finally {
      await db.withActor(actor, tx => tx.query('DELETE FROM public.patient_documents WHERE id=$1', [replacementDocument]));
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: replacementKey }));
    }
  });
  it('exports review provenance with the patient and cascades it when the original record is deleted', async () => {
    const { collectPatientExport } = await import('../clinical/patient-export-data.js');
    const bundle = await db.withActor(actor, tx => collectPatientExport(tx, actor.userId, patient), { repeatableRead: true });
    assert.equal(((bundle as Record<string, unknown>).document_text_reviews as unknown[]).length, 1);
    await db.withActor(actor, tx => tx.query('DELETE FROM public.patient_documents WHERE id=$1', [documentId]));
    assert.equal((await db.withActor(actor, tx => tx.query('SELECT id FROM public.document_text_reviews WHERE document_id=$1', [documentId]))).rowCount, 0);
  });
});
