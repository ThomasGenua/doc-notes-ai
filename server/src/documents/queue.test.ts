import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

describe('document review metadata queue and bounded source checks', { skip: !process.env.DATABASE_URL }, () => {
  let db: typeof import('../db.js'), service: typeof import('./queue.js'), store: Server;
  const actor = { userId: randomUUID(), email: `${randomUUID()}@test.local` }, other = { userId: randomUUID(), email: `${randomUUID()}@test.local` };
  const patient = randomUUID(), otherPatient = randomUUID(), docs = Array.from({ length: 23 }, () => randomUUID());
  let headCount = 0, etag = '"first"', missing = false, duringHead: (() => Promise<void>) | null = null;
  before(async () => {
    store = createServer(async (_req, res) => {
      headCount++;
      const hook = duringHead; duringHead = null; if (hook) await hook();
      res.writeHead(missing ? 404 : 200, { ETag: etag, 'Content-Length': '100' }); res.end();
    });
    await new Promise<void>(resolve => store.listen(0, '127.0.0.1', resolve));
    process.env.S3_ENDPOINT = `http://127.0.0.1:${(store.address() as { port: number }).port}`;
    process.env.AWS_ACCESS_KEY_ID ??= 'test-access-key';
    process.env.AWS_SECRET_ACCESS_KEY ??= 'test-secret-key';
    db = await import('../db.js'); service = await import('./queue.js');
    await db.withoutActor(async tx => {
      for (const who of [actor, other]) await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [who.userId, who.email]);
      for (const id of [patient, otherPatient]) await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Queue')", [id, actor.userId]);
      for (const [index, id] of docs.entries()) await tx.query(`INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size,uploaded_at,description)
        VALUES($1,$2,$3,'Synthetic Queue',$4,$5,'application/pdf',100,$6,'private clinical description')`,
      [id, actor.userId, patient, `file-${index}.pdf`, `${actor.userId}/${id}.pdf`, `2026-01-01T00:00:00.123${String(index).padStart(3, '0')}Z`]);
    });
  });
  after(async () => {
    if (store) await new Promise<void>(resolve => store.close(() => resolve()));
    if (!db) return;
    await db.withoutActor(async tx => {
      await tx.query("SET LOCAL app.allow_destructive_purge='on'");
      await tx.query('DELETE FROM public.patients WHERE physician_id=ANY($1::uuid[])', [[actor.userId, other.userId]]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[actor.userId, other.userId]]);
    });
    await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  const seedReview = async (id: string, state = 'draft') => db.withActor(actor, async tx => {
    await tx.query("SET LOCAL app.document_text_write='on'");
    await tx.query(`INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at)
      VALUES($1,$2,$3,$4,'"first"','en',$5,'[]',CASE WHEN $5='approved' THEN now() ELSE NULL END)
      ON CONFLICT(document_id) DO UPDATE SET state=EXCLUDED.state,reviewed_at=EXCLUDED.reviewed_at,version=document_text_reviews.version+1`,
    [id, actor.userId, patient, `${actor.userId}/${id}.pdf`, state]);
  });
  it('validates closed filters, strict cursor shape and source-check opt-in', () => {
    assert.equal(service.queueInput({}).verify, false);
    for (const body of [{ filter: 'anything' }, { cursor: { id: randomUUID(), uploadedAt: '1' } },
      { cursor: { id: randomUUID(), uploadedAt: '2026-02-30T00:00:00Z' } }, { cursor: [] }, { verifySources: 'yes' }])
      assert.throws(() => service.queueInput(body), { status: 400 });
  });
  it('pages without duplication and never reads or returns source contents on initial load', async () => {
    const first = await service.documentReviewQueue(actor, {});
    assert.equal(first.items.length, 20); assert.ok(first.nextCursor); assert.equal(headCount, 0);
    assert.match(first.nextCursor.uploadedAt, /\.123003Z$/); // microseconds must survive the API cursor
    const second = await service.documentReviewQueue(actor, { cursor: JSON.parse(JSON.stringify(first.nextCursor)) });
    assert.equal(second.items.length, 3); assert.equal(second.nextCursor, null);
    assert.equal(new Set([...first.items, ...second.items].map(row => row.id)).size, 23);
    assert.ok(!JSON.stringify(first).includes('private clinical description')); assert.ok(!JSON.stringify(first).includes('file_path'));
    assert.equal((await service.documentReviewQueue(other, {})).items.length, 0);
  });
  it('a stored approved copy is unchecked until an explicit current-source check', async () => {
    const id = docs[22]!; await seedReview(id, 'approved');
    const first = await service.documentReviewQueue(actor, { filter: 'approved' });
    assert.equal(first.items[0]?.sourceStatus, 'unchecked'); assert.equal(first.items[0]?.state, 'approved');
    const verified = await service.documentReviewQueue(actor, { filter: 'approved', verifySources: true });
    assert.equal(verified.items[0]?.sourceStatus, 'current'); assert.ok(verified.verifiedAt);
    etag = '"replaced"';
    assert.equal((await service.documentReviewQueue(actor, { filter: 'approved', verifySources: true })).items[0]?.sourceStatus, 'changed');
    missing = true;
    assert.equal((await service.documentReviewQueue(actor, { filter: 'approved', verifySources: true })).items[0]?.sourceStatus, 'unavailable');
    missing = false; etag = '"first"';
  });
  it('revalidates patient binding after an asynchronous source check', async () => {
    const id = docs[22]!;
    duringHead = async () => { await db.withActor(actor, tx => tx.query('UPDATE public.patient_documents SET patient_id=$2 WHERE id=$1', [id, otherPatient])); };
    assert.equal((await service.documentReviewQueue(actor, { filter: 'approved', verifySources: true })).items.length, 0);
    await db.withActor(actor, tx => tx.query('UPDATE public.patient_documents SET patient_id=$2 WHERE id=$1', [id, patient]));
  });
  it('flags abandoned extraction and archived read-only charts without granting write access', async () => {
    const id = docs[21]!; await seedReview(id, 'extracting');
    await db.withoutActor(async tx => { await tx.query("SET LOCAL app.document_text_write='on'");
      await tx.query("UPDATE public.document_text_reviews SET updated_at=now()-interval '7 minutes' WHERE document_id=$1", [id]); });
    await db.withActor(actor, tx => tx.query('UPDATE public.patients SET archived_at=now() WHERE id=$1', [patient]));
    const page = await service.documentReviewQueue(actor, { filter: 'extracting' });
    assert.equal(page.items[0]?.abandoned, true); assert.equal(page.items[0]?.archived, true);
    await db.withActor(actor, tx => tx.query('UPDATE public.patients SET archived_at=NULL WHERE id=$1', [patient]));
  });
});
