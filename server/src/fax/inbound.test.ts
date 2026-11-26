import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';

/**
 * Inbound fax: one provider message, one holding item; a replay creates none;
 * an identical PDF under a new provider message is linked to the original.
 * Storage and the document host are injected, so nothing here touches S3, a
 * fax provider or the network.
 *
 * Requires a database, gated like the rest of the suite.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

const TO_FAX = '4165550101';
const FROM_FAX = '9055550100';

describe('inbound fax holding queue and delivery receipts', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let inbound: typeof import('./inbound.js');
  let intakes: typeof import('../clinical/connected/document-intake.js');
  const owner = { userId: randomUUID(), email: `fax-in-${randomUUID()}@test.local` };
  const other = { userId: randomUUID(), email: `fax-in-${randomUUID()}@test.local` };
  let pdf: Buffer;

  const event = (messageId: string) => ({
    event: 'inbound_fax',
    messageId,
    from: FROM_FAX,
    to: TO_FAX,
    pages: 1,
    receivedAt: '2026-11-26T12:00:00.000Z',
    documentUrl: 'https://fax.example.test/synthetic/1.pdf',
  });
  async function pdfWithTitle(title: string): Promise<Buffer> {
    const document = await PDFDocument.create();
    document.addPage([612, 792]);
    document.setTitle(title);
    return Buffer.from(await document.save());
  }
  const deps = {
    fetchDocument: async () => ({ bytes: pdf, contentType: 'application/pdf' as const }),
    storePdf: async () => '"synthetic-etag"',
    pageCount: async () => 1,
  };

  before(async () => {
    db = await import('../db.js');
    inbound = await import('./inbound.js');
    intakes = await import('../clinical/connected/document-intake.js');
    const document = await PDFDocument.create();
    document.addPage([612, 792]);
    pdf = Buffer.from(await document.save());

    await db.withoutActor(async (tx) => {
      for (const actor of [owner, other]) {
        await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [actor.userId, actor.email]);
      }
      // The destination line is the clinic's letterhead fax, which is how an
      // inbound fax is routed to a physician without trusting the caller.
      await tx.query(
        `INSERT INTO public.physician_letterhead(physician_id,clinic_fax) VALUES($1,$2),($3,$4)`,
        [owner.userId, TO_FAX, other.userId, '4165550102'],
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query("SET LOCAL app.allow_destructive_purge='on'");
      await tx.query('DELETE FROM public.fax_jobs WHERE physician_id=ANY($1::uuid[])', [[owner.userId, other.userId]]);
      await tx.query('DELETE FROM public.document_intakes WHERE physician_id=ANY($1::uuid[])', [[owner.userId, other.userId]]);
      await tx.query('DELETE FROM public.patients WHERE physician_id=ANY($1::uuid[])', [[owner.userId, other.userId]]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[owner.userId, other.userId]]);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  it('queues an inbound fax as held, unverified and unassigned', async () => {
    const result = await inbound.ingestInboundFax(event('synthetic-msg-1'), deps);
    assert.equal(result.idempotent, false);
    assert.equal(result.duplicate, false);

    const row = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{
        source: string; sender_fax: string; page_count: number; state: string;
        source_meta: { verification: string }; duplicate_of_intake_id: string | null;
      }>(`SELECT source,sender_fax,page_count,state,source_meta,duplicate_of_intake_id
            FROM public.document_intakes WHERE id=$1`, [result.intakeId]);
      return rows[0]!;
    });
    assert.equal(row.source, 'efax');
    assert.equal(row.sender_fax, FROM_FAX);
    assert.equal(row.page_count, 1);
    assert.equal(row.state, 'held');
    assert.equal(row.source_meta.verification, 'unverified');
    assert.equal(row.duplicate_of_intake_id, null);
  });

  it('returns the same item when the provider retries the webhook', async () => {
    const first = await inbound.ingestInboundFax(event('synthetic-msg-retry'), deps);
    const replay = await inbound.ingestInboundFax(event('synthetic-msg-retry'), deps);
    assert.equal(replay.idempotent, true);
    assert.equal(replay.intakeId, first.intakeId);
    const count = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.document_intakes
          WHERE physician_id=$1 AND source='efax' AND source_ref='synthetic-msg-retry'`,
        [owner.userId],
      );
      return Number(rows[0]!.n);
    });
    assert.equal(count, 1);
  });

  it('links an identical PDF from a different provider message instead of re-filing', async () => {
    // This case needs bytes no earlier case in this file has filed: the dedupe
    // index is content-hash based, so reusing the shared `pdf` would make the
    // assertion depend on the order of the tests above it.
    const shared = pdf;
    pdf = await pdfWithTitle('synthetic-dedupe');
    try {
      const original = await inbound.ingestInboundFax(event('synthetic-msg-original'), deps);
      const duplicate = await inbound.ingestInboundFax(event('synthetic-msg-copy'), deps);
      assert.equal(duplicate.duplicate, true);
      assert.equal(duplicate.duplicateOf, original.intakeId);
      assert.notEqual(duplicate.intakeId, original.intakeId);
    } finally {
      pdf = shared;
    }
  });

  it('does not let a clinician in another practice read the held fax', async () => {
    const result = await inbound.ingestInboundFax(event('synthetic-msg-private'), deps);
    await assert.rejects(
      intakes.documentIntakeAction(other, 'read', { id: result.intakeId }),
      { status: 404 },
    );
  });

  it('applies delivery receipts idempotently and never walks a status backwards', async () => {
    const jobId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.fax_jobs(id,physician_id,recipient_name,recipient_fax,document_kind,subject,body_sha256,status,provider_job_id)
         VALUES($1,$2,'Synthetic Recipient','4165559999','other','Synthetic receipt','${'a'.repeat(64)}','sent','provider-job-1')`,
        [jobId, owner.userId],
      );
    });

    const delivered = await inbound.applyFaxStatus({
      event: 'fax_status', messageId: 'provider-job-1', status: 'delivered', reasonCode: 'OK', occurredAt: '2026-11-26T12:01:00.000Z',
    });
    assert.equal(delivered.status, 'delivered');
    assert.equal(delivered.changed, true);

    const repeated = await inbound.applyFaxStatus({
      event: 'fax_status', messageId: 'provider-job-1', status: 'delivered', reasonCode: 'OK',
    });
    assert.equal(repeated.changed, false);

    const lateSent = await inbound.applyFaxStatus({
      event: 'fax_status', messageId: 'provider-job-1', status: 'sent',
    });
    assert.equal(lateSent.status, 'delivered');

    const row = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ status: string; provider_reason_code: string | null }>(
        'SELECT status,provider_reason_code FROM public.fax_jobs WHERE id=$1',
        [jobId],
      );
      return rows[0]!;
    });
    assert.equal(row.status, 'delivered');
    assert.equal(row.provider_reason_code, 'OK');
  });

  it('records a failure with the provider reason code and does not retry', async () => {
    const jobId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.fax_jobs(id,physician_id,recipient_name,recipient_fax,document_kind,subject,body_sha256,status,provider_job_id)
         VALUES($1,$2,'Synthetic Recipient','4165559999','other','Synthetic failure','${'b'.repeat(64)}','sent','provider-job-2')`,
        [jobId, owner.userId],
      );
    });
    const failed = await inbound.applyFaxStatus({
      event: 'fax_status', messageId: 'provider-job-2', status: 'failed', reasonCode: 'NO_ANSWER',
    });
    assert.equal(failed.status, 'failed');
    const row = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ status: string; provider_reason_code: string | null; failure_detail: string | null }>(
        'SELECT status,provider_reason_code,failure_detail FROM public.fax_jobs WHERE id=$1',
        [jobId],
      );
      return rows[0]!;
    });
    assert.equal(row.status, 'failed');
    assert.equal(row.provider_reason_code, 'NO_ANSWER');
    assert.equal(row.failure_detail, 'NO_ANSWER');
  });
});

