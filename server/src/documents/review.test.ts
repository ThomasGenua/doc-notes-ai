import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

describe('document review database boundaries', { skip: !process.env.DATABASE_URL }, () => {
  let db: typeof import('../db.js');
  let service: typeof import('./service.js');
  const alice = { userId: randomUUID(), email: `doc-${randomUUID()}@test.local` };
  const bob = { userId: randomUUID(), email: `doc-${randomUUID()}@test.local` };
  const patient = randomUUID(), otherPatient = randomUUID(), document = randomUUID();
  const source = `${alice.userId}/${randomUUID()}.pdf`;
  before(async () => {
    db = await import('../db.js'); service = await import('./service.js');
    await db.withoutActor(async tx => {
      for (const actor of [alice, bob]) await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [actor.userId, actor.email]);
      for (const id of [patient, otherPatient]) await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Document')", [id, alice.userId]);
      await tx.query(`INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size)
        VALUES($1,$2,$3,'Synthetic Document','synthetic.pdf',$4,'application/pdf',100)`, [document, alice.userId, patient, source]);
    });
  });
  after(async () => {
    if (!db) return;
    await db.withoutActor(async tx => {
      await tx.query("SET LOCAL app.allow_destructive_purge='on'");
      await tx.query('DELETE FROM public.patients WHERE physician_id=ANY($1::uuid[])', [[alice.userId, bob.userId]]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[alice.userId, bob.userId]]);
    });
    await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  const seed = async () => db.withActor(alice, async tx => {
    await tx.query("SELECT set_config('app.document_text_write','on',true)");
    return (await tx.query(`INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages)
      VALUES($1,$2,$3,$4,'synthetic-etag','en','draft',$5::jsonb)
      ON CONFLICT(document_id) DO UPDATE SET version=document_text_reviews.version+1,state='draft',reviewed_at=NULL,pages=EXCLUDED.pages RETURNING *`,
    [document, alice.userId, patient, source, JSON.stringify([{ page: 1, method: 'ocr', text: 'raw dose 50 mg' }])])).rows[0];
  });
  it('refuses another clinician, another chart and invalid references without touching storage', async () => {
    await assert.rejects(service.documentTextAction(bob, 'get', { patientId: patient, documentId: document }), { status: 404 });
    await assert.rejects(service.documentTextAction(alice, 'get', { patientId: otherPatient, documentId: document }), { status: 404 });
    await assert.rejects(service.documentTextAction(alice, 'get', { patientId: 'invalid', documentId: document }), { status: 400 });
  });
  it('refuses generic approval writes and hides reviews from other clinicians under non-bypass RLS', async () => {
    const row = await seed();
    const visible = await db.withActor(bob, tx => tx.query('SELECT * FROM public.document_text_reviews WHERE id=$1', [row.id]));
    assert.equal(visible.rowCount, 0);
    await assert.rejects(db.withActor(alice, tx => tx.query("UPDATE public.document_text_reviews SET state='approved',reviewed_at=now() WHERE id=$1", [row.id])), { code: '42501' });
  });
  it('keeps raw page provenance immutable and requires explicit page-by-page acknowledgement', () => {
    const sourcePages = [{ page: 1, method: 'ocr' as const, text: 'raw dose 50 mg' }];
    assert.throws(() => service.reviewedPages([{ page: 1, included: true, reviewed: false, text: 'correct dose 5 mg' }], sourcePages), { status: 400 });
    const result = service.reviewedPages([{ page: 1, included: true, reviewed: true, text: 'correct dose 5 mg', method: 'embedded', originalText: 'invented' }], sourcePages);
    assert.equal(result[0]!.text, 'raw dose 50 mg'); assert.equal(result[0]!.method, 'ocr'); assert.equal(result[0]!.reviewedText, 'correct dose 5 mg');
    assert.throws(() => service.reviewedPages([{ page: 2, included: true, reviewed: true, text: 'moved page' }], sourcePages), { status: 400 });
    assert.throws(() => service.reviewedPages([{ page: 1, included: false, reviewed: true, text: '' }], sourcePages), { status: 400 });
    assert.equal(service.reviewedPages([{ page: 1, included: false, reviewed: false, text: '' }], sourcePages, false)[0]!.reviewed, false);
  });
  it('refuses stale discard and removes the extraction, not the original, with PHI-free audit', async () => {
    const row = await seed();
    await assert.rejects(service.documentTextAction(alice, 'discard', { patientId: patient, documentId: document, version: row.version }), { status: 400 });
    await assert.rejects(service.documentTextAction(alice, 'discard', { patientId: patient, documentId: document, reviewId: 'invalid', version: row.version }), { status: 400 });
    await assert.rejects(service.documentTextAction(alice, 'discard', { patientId: patient, documentId: document, reviewId: randomUUID(), version: row.version }), { status: 409 });
    await assert.rejects(service.documentTextAction(alice, 'discard', { patientId: patient, documentId: document, reviewId: row.id, version: row.version - 1 }), { status: 409 });
    assert.equal((await service.documentTextAction(alice, 'discard', { patientId: patient, documentId: document, reviewId: row.id, version: row.version })).review, null);
    const original = await db.withActor(alice, tx => tx.query('SELECT id FROM public.patient_documents WHERE id=$1', [document]));
    assert.equal(original.rowCount, 1);
    const audit = await db.withActor(alice, tx => tx.query("SELECT new_values FROM public.audit_logs WHERE patient_id=$1 AND new_values->>'event'='document_extraction_discarded'", [patient]));
    assert.deepEqual(audit.rows[0]?.new_values, { event: 'document_extraction_discarded', page_count: 0 });
  });
  it('reparenting or replacing a document invalidates the former patient-bound approval', async () => {
    await seed();
    await db.withActor(alice, tx => tx.query('UPDATE public.patient_documents SET patient_id=$2 WHERE id=$1', [document, otherPatient]));
    const review = await db.withActor(alice, tx => tx.query('SELECT id FROM public.document_text_reviews WHERE document_id=$1', [document]));
    assert.equal(review.rowCount, 0);
    await db.withActor(alice, tx => tx.query('UPDATE public.patient_documents SET patient_id=$2 WHERE id=$1', [document, patient]));
    await seed();
    await db.withActor(alice, tx => tx.query('UPDATE public.patient_documents SET file_path=$2 WHERE id=$1', [document, `${alice.userId}/replacement.pdf`]));
    assert.equal((await db.withActor(alice, tx => tx.query('SELECT id FROM public.document_text_reviews WHERE document_id=$1', [document]))).rowCount, 0);
  });
});
