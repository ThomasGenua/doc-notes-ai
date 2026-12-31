import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { Actor } from '../../db.js';

describe(
  'matching specialist reports under row-level security',
  { skip: !process.env.DATABASE_ADMIN_URL },
  () => {
    const owner = { userId: uuid(), email: uuid() + '@example.invalid' },
      other = { userId: uuid(), email: uuid() + '@example.invalid' };
    const patientId = uuid(),
      second = uuid(),
      referralId = uuid(),
      alternative = uuid(),
      documentId = uuid(),
      wrong = uuid(),
      draft = uuid(),
      old = uuid();
    const key = owner.userId + '/' + documentId + '.pdf',
      text = 'The specialist answered the referral question.';
    let storage: Server,
      db: typeof import('../../db.js'),
      run: typeof import('./continuity.js').continuity,
      results: typeof import('./results.js').resultAction,
      etag = '"approved-report"';
    before(async () => {
      storage = createServer((req, res) => {
        if (
          req.method !== 'HEAD' ||
          !(req.url?.endsWith(key) || req.url?.endsWith(owner.userId + '/' + old + '.pdf'))
        ) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { ETag: etag, 'Content-Type': 'application/pdf', 'Content-Length': 1 });
        res.end();
      });
      await new Promise<void>((resolve) => storage.listen(0, '127.0.0.1', resolve));
      process.env.S3_ENDPOINT = `http://127.0.0.1:${(storage.address() as { port: number }).port}`;
      process.env.AWS_ACCESS_KEY_ID = 'synthetic';
      process.env.AWS_SECRET_ACCESS_KEY = 'synthetic';
      db = await import('../../db.js');
      run = (await import('./continuity.js')).continuity;
      results = (await import('./results.js')).resultAction;
      await db.withoutActor(async (tx) => {
        for (const a of [owner, other])
          await tx.query('INSERT INTO public.users(id,email) VALUES($1,$2)', [a.userId, a.email]);
        await tx.query(
          "INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth) VALUES($1,$3,'Synthetic','Report','1980-03-02'),($2,$3,'Another','Chart','1981-02-03')",
          [patientId, second, owner.userId],
        );
        for (const id of [referralId, alternative])
          await tx.query(
            `INSERT INTO public.referrals(id,physician_id,patient_id,patient_name,specialist_name,specialty,reason,status,created_at)
      VALUES($1,$2,$3,'Synthetic Report','Office','Test','Test','pending',now()-interval '10 days')`,
            [id, owner.userId, patientId],
          );
        await tx.query("SET LOCAL app.document_text_write='on'");
        for (const id of [documentId, wrong, draft, old]) {
          const patient = id === wrong ? second : patientId,
            path = owner.userId + '/' + id + '.pdf';
          await tx.query(
            `INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size,uploaded_at)
        VALUES($1,$2,$3,'Test','Report.pdf',$4,'application/pdf',1,now()-$5::int*interval '1 day')`,
            [id, owner.userId, patient, path, id === old ? 20 : 0],
          );
          if (id !== draft)
            await tx.query(
              `INSERT INTO public.document_text_reviews(document_id,physician_id,patient_id,source_path,source_etag,language,state,pages,reviewed_at)
        VALUES($1,$2,$3,$4,$5,'en','approved',$6::jsonb,now())`,
              [
                id,
                owner.userId,
                patient,
                path,
                etag,
                JSON.stringify([
                  { page: 1, method: 'embedded', text, reviewedText: text, included: true, reviewed: true },
                ]),
              ],
            );
        }
      });
    });
    after(async () => {
      storage?.close();
      if (!db) return;
      try {
        await db.withoutActor(async (tx) => {
          await tx.query("SET LOCAL app.allow_destructive_purge='on'");
          await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [owner.userId]);
          await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[owner.userId, other.userId]]);
        });
      } finally {
        await db.pool.end();
        if (db.adminPool !== db.pool) await db.adminPool.end();
      }
    });
    type Page = {
      today: string;
      items: {
        id: string;
        snapshot: string;
        stage: string;
        received: string | null;
        document: string | null;
      }[];
    };
    type Report = { proof: string; canAcknowledge: boolean; content: string; linked: boolean };
    const queue = (filter = 'all', actor: Actor = owner) =>
      run(actor, 'referral-queue', { filter }) as Promise<Page>;
    const target = (p: Page, id: string = referralId) => ({
      referralId: id,
      patientId,
      snapshot: p.items.find((r) => r.id === id)!.snapshot,
    });
    const open = async (p: Page, id: string = referralId) => {
      const selected = { ...target(p, id), documentId };
      const report = (await run(owner, 'referral-report', selected)) as Report;
      return { report, save: { ...selected, proof: report.proof, confirmed: true } };
    };
    it('lists only unlinked approved files from the correct chart after referral and verifies the current object', async () => {
      const page = await queue('documents');
      assert.equal(page.items.length, 2);
      assert.deepEqual((await queue('documents', other)).items, []);
      const b = target(page);
      const options = (await run(owner, 'referral-documents', b)) as { items: { id: string }[] };
      assert.deepEqual(
        options.items.map((i) => i.id),
        [documentId],
      );
      assert.ok(!JSON.stringify(options).includes(text));
      for (const rejected of [old, wrong, draft])
        await assert.rejects(run(owner, 'referral-report', { ...b, documentId: rejected }), { status: 409 });
      await assert.rejects(run(other, 'referral-report', { ...b, documentId }));
      const { report, save } = await open(page);
      assert.equal(report.linked, false);
      assert.ok(report.content.includes(text));
      await assert.rejects(
        run(owner, 'referral-receive', { ...save, confirmed: false, receivedOn: page.today }),
        { status: 400 },
      );
      await assert.rejects(run(owner, 'referral-receive', { ...save, receivedOn: '2099-02-03' }), {
        status: 409,
      });
      etag = '"replaced"';
      await assert.rejects(run(owner, 'referral-receive', { ...save, receivedOn: page.today }));
      etag = '"approved-report"';
      await db.adminPool.query("UPDATE public.patients SET date_of_birth='1981-04-02' WHERE id=$1", [
        patientId,
      ]);
      await assert.rejects(run(owner, 'referral-receive', { ...save, receivedOn: page.today }), {
        status: 409,
      });
      assert.equal((await queue('review')).items.length, 0);
    });
    it('accepts one receipt under contention and keeps the result and acknowledgement decisions independent', async () => {
      const page = await queue('documents');
      const choices = await Promise.all([open(page), open(page, alternative)]);
      const writes = await Promise.allSettled(
        choices.map((c) => run(owner, 'referral-receive', { ...c.save, receivedOn: page.today })),
      );
      assert.equal(writes.filter((w) => w.status === 'fulfilled').length, 1);
      assert.equal((await queue('documents')).items.length, 0);
      const review = await queue('review');
      assert.equal(review.items.length, 1);
      const id = review.items[0]!.id;
      assert.equal(review.items[0]!.document, documentId);
      const pending = async (stage: string) =>
        (await run(owner, 'result-checks', { patientId, stage })) as Page;
      assert.equal((await pending('untracked')).items[0]?.id, documentId);
      const current = await open(review, id);
      assert.ok(current.report.linked);
      assert.equal(current.report.canAcknowledge, false);
      await assert.rejects(run(owner, 'referral-acknowledge', current.save), { status: 409 });
      const source = (await results(owner, 'source', {
        patientId,
        sourceId: documentId,
        kind: 'document',
      })) as { existingId: string | null; hash: string };
      assert.equal(source.existingId, null);
      const item = { patientId, sourceHash: source.hash, id: uuid(), confirmed: true };
      await results(owner, 'start', {
        ...item,
        kind: 'document',
        sourceId: documentId,
        mutationId: uuid(),
        version: 0,
      });
      await results(owner, 'advance', { ...item, version: 1, state: 'reviewed', mutationId: uuid() });
      await assert.rejects(run(owner, 'referral-acknowledge', current.save), { status: 409 });
      assert.equal((await pending('untracked')).items.length, 0);
      assert.equal((await pending('reviewed')).items[0]?.id, documentId);
      const ready = await open(review, id);
      assert.equal(ready.report.canAcknowledge, true);
      const { referralExceptionAction } = await import('./referral-exceptions.js');
      const ref = { patientId, referralId: id };
      const currentStamp = async () => {
        const { referral } = (await referralExceptionAction(owner, 'read', ref)) as {
          referral: { stamp: string };
        };
        return referral.stamp;
      };
      const issue = {
        ...ref,
        sourceStamp: await currentStamp(),
        reason: 'missing_information',
        nextAction: 'Request clarification',
        dueDate: review.today,
        confirmed: true,
      };
      await referralExceptionAction(owner, 'save', { ...issue, version: 0, mutationId: uuid() });
      await assert.rejects(run(owner, 'referral-acknowledge', ready.save), { status: 409 });
      const blocked = await open(await queue('review'), id);
      assert.equal(blocked.report.canAcknowledge, false);
      await assert.rejects(run(owner, 'referral-acknowledge', blocked.save), { status: 409 });
      await referralExceptionAction(owner, 'resolve', {
        ...issue,
        sourceStamp: await currentStamp(),
        version: 1,
        mutationId: uuid(),
      });
      const resolved = await open(await queue('review'), id);
      await run(owner, 'referral-acknowledge', resolved.save);
      assert.equal((await pending('reviewed')).items[0]?.id, documentId);
      await assert.rejects(run(owner, 'referral-acknowledge', resolved.save), { status: 409 });
      assert.equal((await queue('review')).items.length, 0);
      const events = await db.adminPool.query(
        "SELECT kind FROM public.referral_events WHERE referral_id=$1 AND kind IN ('report_received','report_reviewed') ORDER BY kind",
        [id],
      );
      assert.deepEqual(
        events.rows.map((e) => e.kind),
        ['report_received', 'report_reviewed'],
      );
      assert.equal(
        (await db.adminPool.query('SELECT state FROM public.result_followthrough WHERE id=$1', [item.id]))
          .rows[0].state,
        'reviewed',
      );
    });
    it('preserves a fax receipt entered before upload and never logs a second receipt', async () => {
      const id = uuid();
      const original = await db.withActor(owner, async (tx) => {
        await tx.query(
          `INSERT INTO public.referrals(id,physician_id,patient_id,patient_name,specialist_name,specialty,reason,status,created_at)
          VALUES($1,$2,$3,'Test','Office','Test','Test','pending',now()-interval '30 days')`,
          [id, owner.userId, patientId],
        );
        return (
          await tx.query(
            "UPDATE public.referrals SET report_received_at=now()-interval '21 days' WHERE id=$1 RETURNING report_received_at::text AS at",
            [id],
          )
        ).rows[0]!.at;
      });
      const page = await queue('documents');
      const receivedOn = page.items.find((r) => r.id === id)!.received;
      const b = target(page, id);
      const files = (await run(owner, 'referral-documents', b)) as { items: { id: string }[] };
      assert.ok(files.items.some((d) => d.id === old));
      const choice = { ...b, documentId: old };
      const report = (await run(owner, 'referral-report', choice)) as Report;
      assert.equal(report.linked, false);
      const save = { ...choice, proof: report.proof, confirmed: true };
      await assert.rejects(run(owner, 'referral-receive', { ...save, receivedOn: page.today }), {
        status: 409,
      });
      await run(owner, 'referral-receive', { ...save, receivedOn });
      const saved = (
        await db.adminPool.query(
          `SELECT report_received_at::text AS at,report_document_id,acknowledged_at,
          (SELECT count(*)::int FROM public.referral_events WHERE referral_id=$1 AND kind='report_received') AS receipts
          FROM public.referrals WHERE id=$1`,
          [id],
        )
      ).rows[0];
      assert.deepEqual(saved, { at: original, report_document_id: old, acknowledged_at: null, receipts: 1 });
    });
    it('rechecks access even when the queue was open before a restriction', async () => {
      const page = await queue();
      const b = target(page, page.items[0]!.id);
      await db.withActor(owner, (tx) =>
        tx.query(
          "INSERT INTO public.consent_directives(physician_id,patient_id,directive,scope,effective_on) VALUES($1,$2,'withhold_records','Test',public.clinic_today())",
          [owner.userId, patientId],
        ),
      );
      await assert.rejects(run(owner, 'referral-documents', b), { status: 409 });
      await assert.rejects(
        results(owner, 'source', { patientId, kind: 'document', sourceId: documentId, fromReview: true }),
        { status: 403 },
      );
      assert.equal((await queue()).items.length, 0);
    });
  },
);
