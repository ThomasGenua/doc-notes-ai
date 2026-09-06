import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL);

describe('EMR handoff ledger', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const physicianId = randomUUID();
  const otherPhysicianId = randomUUID();
  const patientId = randomUUID();
  const actor = { userId: physicianId, email: 'handoff@test.local' };
  const other = { userId: otherPhysicianId, email: 'other-handoff@test.local' };

  before(async () => {
    db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()), ($3, $4, now())`,
        [physicianId, actor.email, otherPhysicianId, other.email],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Handoff', 'Patient')`,
        [patientId, physicianId],
      );
    });
  });

  after(async () => {
    await db.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.emr_handoff_events WHERE physician_id = ANY($1::uuid[])`, [
        [physicianId, otherPhysicianId],
      ]);
      await tx.query(`DELETE FROM public.emr_handoffs WHERE physician_id = ANY($1::uuid[])`, [
        [physicianId, otherPhysicianId],
      ]);
      await tx.query(
        `DELETE FROM public.note_addenda WHERE note_id IN (
           SELECT id FROM public.patient_notes WHERE physician_id = $1
         )`,
        [physicianId],
      );
      await tx.query(
        `DELETE FROM public.note_revisions WHERE note_id IN (
           SELECT id FROM public.patient_notes WHERE physician_id = $1
         )`,
        [physicianId],
      );
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.patients WHERE id = $1`, [patientId]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, [
        [physicianId, otherPhysicianId],
      ]);
    });
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });

  async function approveNote(): Promise<string> {
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.patient_notes (
           physician_id, patient_id, patient_name, chief_complaint, notes, status
         ) VALUES ($1, $2, 'Handoff Patient', 'Cough', 'Draft', 'soap_pending')
         RETURNING id`,
        [physicianId, patientId],
      ),
    );
    const noteId = rows[0]!.id;
    await db.withActor(actor, (tx) =>
      tx.query(`UPDATE public.patient_notes SET status = 'approved' WHERE id = $1`, [noteId]),
    );
    return noteId;
  }

  it('opens the ledger on approval, not as an EMR confirmation', async () => {
    const noteId = await approveNote();
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ status: string; document_hash: string | null }>(
        `SELECT status, document_hash FROM public.emr_handoffs WHERE note_id = $1`,
        [noteId],
      ),
    );
    assert.equal(rows[0]?.status, 'approved');
    assert.ok(rows[0]?.document_hash);
  });

  it('tracks approved → export_attempted → export_confirmed and records retries', async () => {
    const noteId = await approveNote();

    await assert.rejects(
      db.withActor(actor, (tx) => tx.query(`SELECT public.confirm_emr_export($1)`, [noteId])),
      (error: { message?: string }) => /export attempt/i.test(error.message ?? ''),
    );

    const attempted = await db.withActor(actor, async (tx) => {
      const { rows } = await tx.query<{ row: { status: string; retry_count: number } }>(
        `SELECT to_jsonb(f) AS row FROM public.record_emr_export_attempt($1, $2, $3, $4, $5) AS f`,
        [noteId, 'Oscar', 'download', null, null],
      );
      return rows[0]!.row;
    });
    assert.equal(attempted.status, 'export_attempted');
    assert.equal(attempted.retry_count, 0);

    const retried = await db.withActor(actor, async (tx) => {
      const { rows } = await tx.query<{ row: { retry_count: number; failure_code: string | null } }>(
        `SELECT to_jsonb(f) AS row FROM public.record_emr_export_attempt($1, $2, $3, $4, $5) AS f`,
        [noteId, 'Oscar', 'manual', null, 'timeout'],
      );
      return rows[0]!.row;
    });
    assert.equal(retried.retry_count, 1);
    assert.equal(retried.failure_code, 'timeout');

    const confirmed = await db.withActor(actor, async (tx) => {
      const { rows } = await tx.query<{ row: { status: string; destination: string } }>(
        `SELECT to_jsonb(f) AS row FROM public.confirm_emr_export($1, $2, $3, $4) AS f`,
        [noteId, 'Oscar', 'manual', null],
      );
      return rows[0]!.row;
    });
    assert.equal(confirmed.status, 'export_confirmed');
    assert.equal(confirmed.destination, 'Oscar');

    const { rows: events } = await db.withActor(actor, (tx) =>
      tx.query<{ status: string }>(
        `SELECT e.status FROM public.emr_handoff_events e
           JOIN public.emr_handoffs h ON h.id = e.handoff_id
          WHERE h.note_id = $1
          ORDER BY e.created_at`,
        [noteId],
      ),
    );
    assert.deepEqual(
      events.map((e) => e.status),
      ['approved', 'export_attempted', 'export_failed', 'export_confirmed'],
    );
  });

  /**
   * Re-filing a note that was corrected after it was handed off.
   *
   * The ledger refuses to re-open a confirmed handoff, which is right for every
   * reason except the one the addendum feature exists for. A clinician who
   * files a note and then corrects it otherwise has a chart entry the EMR does
   * not have and no way to record having re-filed it.
   *
   * The permission is checked against the stored addendum rather than asserted
   * by the caller, so these tests are about what the DATABASE will allow.
   */
  async function confirmedNote(): Promise<string> {
    const noteId = await approveNote();
    await db.withActor(actor, (tx) =>
      tx.query(`SELECT public.record_emr_export_attempt($1, $2, $3, $4, $5)`, [
        noteId,
        'clinic EMR',
        'download',
        null,
        null,
      ]),
    );
    await db.withActor(actor, (tx) =>
      tx.query(`SELECT public.confirm_emr_export($1, $2, $3, $4)`, [noteId, 'clinic EMR', 'download', null]),
    );
    return noteId;
  }

  async function addAddendum(noteId: string): Promise<void> {
    await db.withActor(actor, (tx) =>
      tx.query(`SELECT public.add_note_addendum($1, $2, $3)`, [
        noteId,
        'Dose corrected to 2.5 mg.',
        'Transcription error',
      ]),
    );
  }

  it('still refuses to re-open a confirmed handoff that was never corrected', async () => {
    const noteId = await confirmedNote();
    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(`SELECT public.record_emr_export_attempt($1, $2, $3, $4, $5)`, [
          noteId,
          'clinic EMR',
          'download',
          null,
          null,
        ]),
      ),
      // And the refusal now says what would make it legitimate.
      (error: { message?: string }) => /already confirmed/i.test(error.message ?? '')
        && /addendum/i.test(error.message ?? ''),
    );
  });

  it('lets an amended note be filed again, and clears the stale confirmation', async () => {
    const noteId = await confirmedNote();
    await addAddendum(noteId);

    const reopened = await db.withActor(actor, async (tx) => {
      const { rows } = await tx.query<{
        row: { status: string; confirmed_at: string | null; retry_count: number };
      }>(
        `SELECT to_jsonb(f) AS row FROM public.record_emr_export_attempt($1, $2, $3, $4, $5) AS f`,
        [noteId, 'clinic EMR', 'download', null, null],
      );
      return rows[0]!.row;
    });

    assert.equal(reopened.status, 'export_attempted');
    // Leaving the old confirmation would have the row claim to be confirmed
    // and awaiting confirmation at the same time.
    assert.equal(reopened.confirmed_at, null);
    // A re-file is a new cycle, not a failed retry of the old one.
    assert.equal(reopened.retry_count, 0);
  });

  it('keeps the previous confirmation in the append-only history', async () => {
    const noteId = await confirmedNote();
    await addAddendum(noteId);
    await db.withActor(actor, (tx) =>
      tx.query(`SELECT public.record_emr_export_attempt($1, $2, $3, $4, $5)`, [
        noteId,
        'clinic EMR',
        'download',
        null,
        null,
      ]),
    );
    await db.withActor(actor, (tx) =>
      tx.query(`SELECT public.confirm_emr_export($1, $2, $3, $4)`, [noteId, 'clinic EMR', 'download', null]),
    );

    const { rows: events } = await db.withActor(actor, (tx) =>
      tx.query<{ status: string }>(
        `SELECT e.status FROM public.emr_handoff_events e
           JOIN public.emr_handoffs h ON h.id = e.handoff_id
          WHERE h.note_id = $1
          ORDER BY e.created_at`,
        [noteId],
      ),
    );

    // Both filings are on the record. Clearing confirmed_at on the row loses
    // nothing, because this is where the history actually lives.
    assert.deepEqual(
      events.map((e) => e.status),
      ['approved', 'export_attempted', 'export_confirmed', 'export_attempted', 'export_confirmed'],
    );
  });

  it('does not let an addendum written before the handoff re-open it', async () => {
    // It was already in the document that was filed, so it is not a reason to
    // file again — and treating it as one would make the guard meaningless,
    // since almost every corrected note has an earlier addendum too.
    const noteId = await approveNote();
    await addAddendum(noteId);
    await db.withActor(actor, (tx) =>
      tx.query(`SELECT public.record_emr_export_attempt($1, $2, $3, $4, $5)`, [
        noteId,
        'clinic EMR',
        'download',
        null,
        null,
      ]),
    );
    await db.withActor(actor, (tx) =>
      tx.query(`SELECT public.confirm_emr_export($1, $2, $3, $4)`, [noteId, 'clinic EMR', 'download', null]),
    );

    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(`SELECT public.record_emr_export_attempt($1, $2, $3, $4, $5)`, [
          noteId,
          'clinic EMR',
          'download',
          null,
          null,
        ]),
      ),
      (error: { message?: string }) => /already confirmed/i.test(error.message ?? ''),
    );
  });

  it('does not let another clinician re-open an amended handoff', async () => {
    const noteId = await confirmedNote();
    await addAddendum(noteId);

    await assert.rejects(
      db.withActor(other, (tx) =>
        tx.query(`SELECT public.record_emr_export_attempt($1, $2, $3, $4, $5)`, [
          noteId,
          'clinic EMR',
          'download',
          null,
          null,
        ]),
      ),
      (error: { message?: string }) => /not authorized|note not found/i.test(error.message ?? ''),
    );
  });

  it('does not show one clinician another clinician\'s handoff', async () => {
    const noteId = await approveNote();
    const { rows } = await db.withActor(other, (tx) =>
      tx.query(`SELECT id FROM public.emr_handoffs WHERE note_id = $1`, [noteId]),
    );
    assert.equal(rows.length, 0);
  });
});
