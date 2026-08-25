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

  it('does not show one clinician another clinician\'s handoff', async () => {
    const noteId = await approveNote();
    const { rows } = await db.withActor(other, (tx) =>
      tx.query(`SELECT id FROM public.emr_handoffs WHERE note_id = $1`, [noteId]),
    );
    assert.equal(rows.length, 0);
  });
});
