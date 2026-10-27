import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

process.env.DATABASE_URL ??= 'postgres://gptdoc_api@localhost:5432/gptdoc';
process.env.JWT_SIGNING_KEY ??= 'test-signing-key-that-is-long-enough';
process.env.CORS_ORIGINS ??= 'http://localhost:5173';

/**
 * Migration 0027, against real Postgres as the non-BYPASSRLS API role.
 *
 * Three groups. Overlap: an intentionally overbooked visit moves through its
 * day, and every protection the conflict trigger already had still holds.
 * Finish my day: which note documents a visit, kept by trigger and immune to a
 * client write, and an expired recording that can be acknowledged once.
 * Follow-up tasks: a reminder made from a note keeps its patient and source
 * and cannot be born overdue.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL);

const overlap = (error: { code?: string }) => error.code === '23P01';
const checkViolation = (error: { code?: string }) => error.code === '23514';

describe('migration 0027', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const physicianId = randomUUID();
  const otherPhysicianId = randomUUID();
  const patientId = randomUUID();
  const otherPatientId = randomUUID();
  const actor = { userId: physicianId, email: 'clinic-0027@test.local' };
  let server: Server;
  let baseUrl = '';
  let token = '';
  const otherActor = { userId: otherPhysicianId, email: 'clinic-0027-other@test.local' };

  /** A far-future day per test group so bookings never collide with another suite's. */
  let dayCounter = 0;
  const nextDay = () => new Date(Date.UTC(2031, 0, 2 + dayCounter++, 14, 0, 0));

  before(async () => {
    db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      for (const [id, tag] of [[physicianId, 'a'], [otherPhysicianId, 'b']] as const) {
        await tx.query(
          `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`,
          [id, `clinic-0027-${tag}-${id}@test.local`],
        );
        // Clinical routes require an active subscription (#252).
        await tx.query(
          `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status) VALUES ($1, 'pro_monthly', 'active')`,
          [id],
        );
      }
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Day', 'Fixes'), ($3, $2, 'Other', 'Fixes')`,
        [patientId, physicianId, otherPatientId],
      );
    });
    const { buildApp } = await import('../app.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    token = await issueAccessToken({ userId: physicianId, email: actor.email });
    server = createServer(buildApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.encounter_recordings WHERE physician_id = ANY($1)`, [[physicianId, otherPhysicianId]]);
      await tx.query(`DELETE FROM public.tasks WHERE physician_id = ANY($1)`, [[physicianId, otherPhysicianId]]);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = ANY($1)`, [[physicianId, otherPhysicianId]]);
      await tx.query(`DELETE FROM public.appointments WHERE physician_id = ANY($1)`, [[physicianId, otherPhysicianId]]);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = ANY($1)`, [[physicianId, otherPhysicianId]]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1)`, [[physicianId, otherPhysicianId]]);
    });
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });

  async function book(
    start: Date,
    options: { minutes?: number; override?: boolean; physician?: string; patient?: string } = {},
  ): Promise<string> {
    const who = options.physician === otherPhysicianId ? otherActor : actor;
    const { rows } = await db.withActor(who, (tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.appointments (
           physician_id, patient_id, patient_name, appointment_type,
           scheduled_at, duration_minutes, overlap_override, last_event_reason
         ) VALUES ($1, $2, 'Day Fixes', 'follow-up', $3, $4, $5, 'Booked')
         RETURNING id`,
        [options.physician ?? physicianId, options.patient ?? patientId, start, options.minutes ?? 30, options.override ?? false],
      ),
    );
    return rows[0]!.id;
  }

  const setStatus = (id: string, status: string) =>
    db.withActor(actor, (tx) =>
      tx.query(`UPDATE public.appointments SET status = $2, last_event_reason = 'test' WHERE id = $1`, [id, status]),
    );

  const statusOf = async (id: string) =>
    (
      await db.withActor(actor, (tx) =>
        tx.query<{ status: string }>(`SELECT status FROM public.appointments WHERE id = $1`, [id]),
      )
    ).rows[0]!.status;

  describe('overlap', () => {
    it('lets both halves of an intentional overbook move through the whole day', async () => {
      const start = nextDay();
      const first = await book(start);
      const second = await book(start, { override: true });

      // The visit booked FIRST carries no override. It used to be refused at
      // every step: check-in, start, complete.
      for (const status of ['checked-in', 'in-room', 'with-provider', 'checkout', 'completed']) {
        await setStatus(first, status);
        assert.equal(await statusOf(first), status);
      }
      for (const status of ['checked-in', 'with-provider', 'completed']) {
        await setStatus(second, status);
        assert.equal(await statusOf(second), status);
      }
    });

    it('still refuses a new booking into a taken slot', async () => {
      const start = nextDay();
      await book(start);
      await assert.rejects(book(start), overlap);
      await assert.rejects(book(new Date(start.getTime() + 10 * 60_000)), overlap);
    });

    it('still refuses a new booking into a slot held by an overbooked pair', async () => {
      const start = nextDay();
      await book(start);
      await book(start, { override: true });
      await assert.rejects(book(start), overlap);
    });

    it('still allows a new booking next to, but not over, an existing one', async () => {
      const start = nextDay();
      await book(start, { minutes: 30 });
      await book(new Date(start.getTime() + 30 * 60_000), { minutes: 30 });
    });

    it('still refuses moving a booking onto another one', async () => {
      const start = nextDay();
      await book(start);
      const later = await book(new Date(start.getTime() + 60 * 60_000));
      await assert.rejects(
        db.withActor(actor, (tx) =>
          tx.query(`UPDATE public.appointments SET scheduled_at = $2 WHERE id = $1`, [later, start]),
        ),
        overlap,
      );
    });

    it('still refuses moving the first-booked visit of an overbooked pair onto a third', async () => {
      const start = nextDay();
      const first = await book(start);
      await book(start, { override: true });
      const third = new Date(start.getTime() + 60 * 60_000);
      await book(third);
      await assert.rejects(
        db.withActor(actor, (tx) =>
          tx.query(`UPDATE public.appointments SET scheduled_at = $2 WHERE id = $1`, [first, third]),
        ),
        overlap,
      );
    });

    it('lets a visit move to a free time', async () => {
      const start = nextDay();
      const id = await book(start);
      await book(start, { override: true });
      await db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.appointments SET scheduled_at = $2 WHERE id = $1`, [
          id,
          new Date(start.getTime() + 3 * 60 * 60_000),
        ]),
      );
    });

    it('still refuses lengthening a visit into the next one', async () => {
      const start = nextDay();
      const first = await book(start, { minutes: 30 });
      await book(new Date(start.getTime() + 30 * 60_000), { minutes: 30 });
      await assert.rejects(
        db.withActor(actor, (tx) =>
          tx.query(`UPDATE public.appointments SET duration_minutes = 60 WHERE id = $1`, [first]),
        ),
        overlap,
      );
    });

    it('still refuses withdrawing the override while the visits overlap', async () => {
      const start = nextDay();
      await book(start);
      const second = await book(start, { override: true });
      await assert.rejects(
        db.withActor(actor, (tx) =>
          tx.query(`UPDATE public.appointments SET overlap_override = false WHERE id = $1`, [second]),
        ),
        overlap,
      );
    });

    it('still refuses coming back from no-show into a taken slot', async () => {
      const start = nextDay();
      await book(start);
      const second = await book(start, { override: true });
      await setStatus(second, 'no-show');
      // Nothing in the status rules lets a no-show reopen, so this is forced
      // past them: the conflict check has to hold by itself, as it did.
      await assert.rejects(
        db.withoutActor((tx) =>
          tx.query(
            `UPDATE public.appointments SET status = 'scheduled', overlap_override = false WHERE id = $1`,
            [second],
          ),
        ),
        overlap,
      );
    });

    it('still refuses coming back from cancelled into a taken slot', async () => {
      const start = nextDay();
      const first = await book(start);
      await setStatus(first, 'cancelled');
      await book(start);
      await assert.rejects(
        db.withoutActor((tx) => tx.query(`UPDATE public.appointments SET status = 'scheduled' WHERE id = $1`, [first])),
        overlap,
      );
    });

    it('does not let another clinician\'s calendar block a check-in', async () => {
      const start = nextDay();
      const mine = await book(start);
      await book(start, { physician: otherPhysicianId, patient: otherPatientId }).catch(() => undefined);
      await setStatus(mine, 'checked-in');
    });
  });

  describe('finish my day: the note that documents a visit', () => {
    async function note(appointmentId: string | null, status = 'soap_pending'): Promise<string> {
      const { rows } = await db.withActor(actor, (tx) =>
        tx.query<{ id: string }>(
          `INSERT INTO public.patient_notes (physician_id, patient_id, patient_name, appointment_id, status, notes)
           VALUES ($1, $2, 'Day Fixes', $3, $4, 'note') RETURNING id`,
          [physicianId, patientId, appointmentId, status],
        ),
      );
      return rows[0]!.id;
    }

    const documentingOf = async (appointmentId: string) =>
      (
        await db.withActor(actor, (tx) =>
          tx.query<{ documenting_note_id: string | null }>(
            `SELECT documenting_note_id FROM public.appointments WHERE id = $1`,
            [appointmentId],
          ),
        )
      ).rows[0]!.documenting_note_id;

    it('is empty for a visit with no note, and follows the newest non-rejected note', async () => {
      const visit = await book(nextDay());
      assert.equal(await documentingOf(visit), null);

      const older = await note(visit);
      assert.equal(await documentingOf(visit), older);

      // created_at decides "newest", so make the second one strictly later.
      await new Promise((resolve) => setTimeout(resolve, 15));
      const newer = await note(visit);
      assert.equal(await documentingOf(visit), newer);

      // A rejected note documents nothing: the visit falls back to the older
      // one, and back to nothing when both are rejected.
      await db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.patient_notes SET status = 'rejected', rejection_reason = 'redo' WHERE id = $1`, [newer]),
      );
      assert.equal(await documentingOf(visit), older);
      await db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.patient_notes SET status = 'rejected', rejection_reason = 'redo' WHERE id = $1`, [older]),
      );
      assert.equal(await documentingOf(visit), null);
    });

    it('moves with a note that is filed against another visit, and when it is deleted', async () => {
      const a = await book(nextDay());
      const b = await book(nextDay());
      const id = await note(a);
      assert.equal(await documentingOf(a), id);

      await db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.patient_notes SET appointment_id = $2 WHERE id = $1`, [id, b]),
      );
      assert.equal(await documentingOf(a), null);
      assert.equal(await documentingOf(b), id);

      await db.withActor(actor, (tx) => tx.query(`DELETE FROM public.patient_notes WHERE id = $1`, [id]));
      assert.equal(await documentingOf(b), null);
    });

    it('counts a signed note, and ignores a client write to the column', async () => {
      const visit = await book(nextDay());
      const id = await note(visit);
      const stray = await note(null);
      await db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.patient_notes SET status = 'approved' WHERE id = $1`, [id]),
      );
      assert.equal(await documentingOf(visit), id);

      // The column is derived; naming it in an update changes nothing.
      await db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.appointments SET documenting_note_id = $2 WHERE id = $1`, [visit, stray]),
      );
      assert.equal(await documentingOf(visit), id);
      await db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.appointments SET documenting_note_id = NULL WHERE id = $1`, [visit]),
      );
      assert.equal(await documentingOf(visit), id);
    });

    it('does not touch a visit\'s status, time or history when a note is filed', async () => {
      const visit = await book(nextDay());
      await setStatus(visit, 'checked-in');
      const before = (
        await db.withActor(actor, (tx) =>
          tx.query<{ n: string }>(`SELECT count(*) AS n FROM public.appointment_events WHERE appointment_id = $1`, [visit]),
        )
      ).rows[0]!.n;
      await note(visit);
      const after = (
        await db.withActor(actor, (tx) =>
          tx.query<{ n: string }>(`SELECT count(*) AS n FROM public.appointment_events WHERE appointment_id = $1`, [visit]),
        )
      ).rows[0]!.n;
      assert.equal(after, before);
      assert.equal(await statusOf(visit), 'checked-in');
    });

    it("does not let another clinician's note mark a visit as documented", async () => {
      const visit = await book(nextDay());
      // Filed by the other clinician against this clinician's visit — which no
      // policy should allow, so it is put there directly. The visit must stay
      // undocumented rather than disappear from its own clinician's list.
      const stray = randomUUID();
      const inserted = await db
        .withoutActor((tx) =>
          tx.query(
            `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, appointment_id, status, notes)
             VALUES ($1, $2, $3, 'Other Fixes', $4, 'soap_pending', 'stray')`,
            [stray, otherPhysicianId, otherPatientId, visit],
          ),
        )
        .then(() => true, () => false);
      // Either the database refuses the row outright, or it exists and does not count.
      assert.equal(await documentingOf(visit), null, inserted ? 'the stray note documented the visit' : 'unexpected');
    });

    it('opens an EMR ledger row for every note that is signed, which is what finds it at the end of the day', async () => {
      const visit = await book(nextDay());
      const id = await note(visit);
      const ledger = () =>
        db.withActor(actor, (tx) =>
          tx.query<{ status: string }>(`SELECT status FROM public.emr_handoffs WHERE note_id = $1`, [id]),
        );
      assert.equal((await ledger()).rows.length, 0, 'an unsigned note has no ledger row');
      await db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.patient_notes SET status = 'approved' WHERE id = $1`, [id]),
      );
      const rows = (await ledger()).rows;
      assert.deepEqual(rows.map((row) => row.status), ['approved']);
    });

    it('lists an undocumented visit that happened and no other, through the narrow index', async () => {
      const seen = await book(nextDay());
      await setStatus(seen, 'checked-in');
      const documented = await book(nextDay());
      await setStatus(documented, 'checked-in');
      await note(documented);
      const notYet = await book(nextDay());

      const { rows } = await db.withActor(actor, (tx) =>
        tx.query<{ id: string }>(
          `SELECT id FROM public.appointments
            WHERE physician_id = $1
              AND status = ANY($2)
              AND documenting_note_id IS NULL
              AND id = ANY($3)`,
          [physicianId, ['checked-in', 'in-room', 'with-provider', 'checkout', 'completed'], [seen, documented, notYet]],
        ),
      );
      assert.deepEqual(rows.map((row) => row.id), [seen]);
    });
  });

  describe('finish my day: an expired recording', () => {
    async function recording(status: string): Promise<string> {
      const { rows } = await db.withActor(actor, (tx) =>
        tx.query<{ id: string }>(
          `INSERT INTO public.encounter_recordings (physician_id, patient_id, status)
           VALUES ($1, $2, $3) RETURNING id`,
          [physicianId, patientId, status],
        ),
      );
      return rows[0]!.id;
    }

    it('can be acknowledged once it has expired', async () => {
      const id = await recording('expired');
      const { rows } = await db.withActor(actor, (tx) =>
        tx.query<{ expiry_acknowledged_at: string | null }>(
          `UPDATE public.encounter_recordings SET expiry_acknowledged_at = now()
            WHERE id = $1 RETURNING expiry_acknowledged_at`,
          [id],
        ),
      );
      assert.ok(rows[0]!.expiry_acknowledged_at);
    });

    it('cannot be acknowledged while it is live, claimed or discarded', async () => {
      for (const status of ['recording', 'claimed', 'discarded']) {
        const id = await recording(status);
        await assert.rejects(
          db.withActor(actor, (tx) =>
            tx.query(`UPDATE public.encounter_recordings SET expiry_acknowledged_at = now() WHERE id = $1`, [id]),
          ),
          checkViolation,
        );
      }
    });

    it('cannot be inserted already acknowledged as a live recording', async () => {
      await assert.rejects(
        db.withActor(actor, (tx) =>
          tx.query(
            `INSERT INTO public.encounter_recordings (physician_id, patient_id, status, expiry_acknowledged_at)
             VALUES ($1, $2, 'recording', now())`,
            [physicianId, patientId],
          ),
        ),
        checkViolation,
      );
    });

    it('is refused for another clinician\'s recording', async () => {
      const id = await recording('expired');
      const { rowCount } = await db.withActor(otherActor, (tx) =>
        tx.query(`UPDATE public.encounter_recordings SET expiry_acknowledged_at = now() WHERE id = $1`, [id]),
      );
      assert.equal(rowCount, 0);
    });
  });

  describe('follow-up tasks made from a note', () => {
    async function noteWithTask(dueDate: string | null = '2031-06-01') {
      const { rows: noteRows } = await db.withActor(actor, (tx) =>
        tx.query<{ id: string; version: number }>(
          `INSERT INTO public.patient_notes (physician_id, patient_id, patient_name, notes, status)
           VALUES ($1, $2, 'Day Fixes', 'PLAN: refer to cardiology.', 'soap_pending')
           RETURNING id, version`,
          [physicianId, patientId],
        ),
      );
      const note = noteRows[0]!;
      await db.withActor(actor, (tx) =>
        tx.query(`SELECT public.create_note_follow_up_tasks($1, $2, $3::jsonb, NULL)`, [
          note.id,
          note.version,
          JSON.stringify([
            {
              title: 'Refer to cardiology',
              task_type: 'referral',
              priority: 'medium',
              due_date: dueDate,
              source_quote: 'refer to cardiology',
              fingerprint: `fp-${randomUUID()}`,
            },
          ]),
        ]),
      );
      const { rows } = await db.withActor(actor, (tx) =>
        tx.query<{ id: string; source_note_version: number; patient_id: string }>(
          `SELECT id, source_note_version, patient_id FROM public.tasks WHERE source_note_id = $1`,
          [note.id],
        ),
      );
      return { note, task: rows[0]! };
    }

    const patch = (taskId: string, assignments: string, values: unknown[] = []) =>
      db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.tasks SET ${assignments} WHERE id = $1`, [taskId, ...values]),
      );

    it('cannot be moved to another patient', async () => {
      const { task } = await noteWithTask();
      await assert.rejects(patch(task.id, 'patient_id = $2', [otherPatientId]), checkViolation);
      await assert.rejects(patch(task.id, 'patient_id = NULL'), checkViolation);
    });

    it('cannot be re-pointed, re-quoted or re-labelled', async () => {
      const { task } = await noteWithTask();
      const { note: elsewhere } = await noteWithTask();
      await assert.rejects(patch(task.id, 'source_note_id = $2', [elsewhere.id]), checkViolation);
      await assert.rejects(patch(task.id, 'source_note_id = NULL'), checkViolation);
      await assert.rejects(patch(task.id, `source_quote = 'something else'`), checkViolation);
      await assert.rejects(patch(task.id, `origin = 'manual'`), checkViolation);
    });

    it('cannot be made to look reconciled by a plain update', async () => {
      const { task } = await noteWithTask();
      await assert.rejects(patch(task.id, 'source_note_version = 99'), checkViolation);
      await assert.rejects(patch(task.id, 'source_reconciled_at = now()'), checkViolation);
    });

    it('still takes ordinary edits, and the reconcile function still moves the version', async () => {
      const { note, task } = await noteWithTask();
      await patch(task.id, `title = 'Refer to cardiology (urgent)', priority = 'high'`);

      // The note is edited under the task, then the clinician reconciles.
      await db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.patient_notes SET notes = 'PLAN: refer to cardiology and repeat the ECG.' WHERE id = $1`, [note.id]),
      );
      const { rows: bumped } = await db.withActor(actor, (tx) =>
        tx.query<{ version: number }>(`SELECT version FROM public.patient_notes WHERE id = $1`, [note.id]),
      );
      const noteVersion = bumped[0]!.version;
      await db.withActor(actor, (tx) => tx.query(`SELECT public.reconcile_task_source($1)`, [task.id]));

      const { rows } = await db.withActor(actor, (tx) =>
        tx.query<{ source_note_version: number; source_reconciled_at: string | null; title: string }>(
          `SELECT source_note_version, source_reconciled_at, title FROM public.tasks WHERE id = $1`,
          [task.id],
        ),
      );
      assert.equal(rows[0]!.source_note_version, noteVersion);
      assert.ok(rows[0]!.source_reconciled_at);
      assert.equal(rows[0]!.title, 'Refer to cardiology (urgent)');

      // The permission for one reconcile does not outlive it.
      await assert.rejects(patch(task.id, 'source_note_version = 1'), checkViolation);
    });

    it('does not let one task\'s reconcile carry another task\'s edit in the same transaction', async () => {
      const { task } = await noteWithTask();
      const { task: other } = await noteWithTask();
      await assert.rejects(
        db.withActor(actor, async (tx) => {
          await tx.query(`SELECT public.reconcile_task_source($1)`, [task.id]);
          await tx.query(`UPDATE public.tasks SET source_note_version = 99 WHERE id = $1`, [other.id]);
        }),
        checkViolation,
      );
    });

    it('follows its patient through a merge', async () => {
      const keep = randomUUID();
      const duplicate = randomUUID();
      await db.withoutActor((tx) =>
        tx.query(
          `INSERT INTO public.patients (id, physician_id, first_name, last_name)
           VALUES ($1, $3, 'Keep', 'Merge'), ($2, $3, 'Dup', 'Merge')`,
          [keep, duplicate, physicianId],
        ),
      );
      const { rows: noteRows } = await db.withActor(actor, (tx) =>
        tx.query<{ id: string; version: number }>(
          `INSERT INTO public.patient_notes (physician_id, patient_id, patient_name, notes, status)
           VALUES ($1, $2, 'Dup Merge', 'PLAN: recheck bloods.', 'soap_pending') RETURNING id, version`,
          [physicianId, duplicate],
        ),
      );
      const note = noteRows[0]!;
      await db.withActor(actor, (tx) =>
        tx.query(`SELECT public.create_note_follow_up_tasks($1, $2, $3::jsonb, NULL)`, [
          note.id,
          note.version,
          JSON.stringify([{ title: 'Recheck bloods', fingerprint: `fp-${randomUUID()}` }]),
        ]),
      );

      await db.withActor(actor, (tx) => tx.query(`SELECT public.merge_patients($1, $2)`, [keep, duplicate]));

      const { rows } = await db.withActor(actor, (tx) =>
        tx.query<{ patient_id: string }>(`SELECT patient_id FROM public.tasks WHERE source_note_id = $1`, [note.id]),
      );
      assert.equal(rows[0]!.patient_id, keep);
    });

    it('is left alone when the note it came from is deleted, and then no longer guarded', async () => {
      const { note, task } = await noteWithTask();
      await db.withActor(actor, (tx) => tx.query(`DELETE FROM public.patient_notes WHERE id = $1`, [note.id]));
      const { rows } = await db.withActor(actor, (tx) =>
        tx.query<{ source_note_id: string | null }>(`SELECT source_note_id FROM public.tasks WHERE id = $1`, [task.id]),
      );
      assert.equal(rows[0]!.source_note_id, null);
      // A task with no source note is an ordinary one again.
      await patch(task.id, 'patient_id = $2', [otherPatientId]);
    });

    it('survives the removal of its note and of its patient even when the removal is not made through the API', async () => {
      // The reference actions run as the table owner when the connection is the
      // API role; through the admin connection nothing changes role, so the
      // guard has to recognise "the row it pointed at is gone" itself.
      const throwaway = randomUUID();
      await db.withoutActor((tx) =>
        tx.query(`INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'Gone', 'Soon')`, [throwaway, physicianId]),
      );
      const { rows: noteRows } = await db.withActor(actor, (tx) =>
        tx.query<{ id: string; version: number }>(
          `INSERT INTO public.patient_notes (physician_id, patient_id, patient_name, notes, status)
           VALUES ($1, $2, 'Gone Soon', 'PLAN: recheck.', 'soap_pending') RETURNING id, version`,
          [physicianId, throwaway],
        ),
      );
      const note = noteRows[0]!;
      await db.withActor(actor, (tx) =>
        tx.query(`SELECT public.create_note_follow_up_tasks($1, $2, $3::jsonb, NULL)`, [
          note.id,
          note.version,
          JSON.stringify([{ title: 'Recheck', fingerprint: `fp-${randomUUID()}` }]),
        ]),
      );
      await db.withoutActor(async (tx) => {
        await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
        await tx.query(`DELETE FROM public.patient_notes WHERE id = $1`, [note.id]);
        await tx.query(`DELETE FROM public.patients WHERE id = $1`, [throwaway]);
      });
      const { rows } = await db.withActor(actor, (tx) =>
        tx.query<{ source_note_id: string | null; patient_id: string | null }>(
          `SELECT source_note_id, patient_id FROM public.tasks WHERE title = 'Recheck' AND physician_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [physicianId],
        ),
      );
      assert.equal(rows[0]!.source_note_id, null);
      assert.equal(rows[0]!.patient_id, null);
    });

    it('cannot be re-pointed through the data API either', async () => {
      // The route that reproduced the defect: one PATCH moved a note-derived
      // task to another patient and set a version that looked reconciled.
      const { task } = await noteWithTask();
      const patchOverHttp = (body: Record<string, unknown>) =>
        fetch(`${baseUrl}/data/tasks?id=eq.${task.id}`, {
          method: 'PATCH',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
      assert.equal((await patchOverHttp({ patient_id: otherPatientId })).status, 400);
      assert.equal((await patchOverHttp({ source_note_version: 99 })).status, 400);
      assert.equal((await patchOverHttp({ origin: 'manual', source_quote: 'x' })).status, 400);
      const { rows } = await db.withActor(actor, (tx) =>
        tx.query<{ patient_id: string; source_note_version: number; origin: string }>(
          `SELECT patient_id, source_note_version, origin FROM public.tasks WHERE id = $1`,
          [task.id],
        ),
      );
      assert.equal(rows[0]!.patient_id, patientId);
      assert.equal(rows[0]!.source_note_version, task.source_note_version);
      assert.equal(rows[0]!.origin, 'note-review');
      // An ordinary edit still goes through.
      assert.equal((await patchOverHttp({ title: 'Renamed', priority: 'high' })).status, 200);
    });

    it('leaves a manually created task fully editable', async () => {
      const { rows } = await db.withActor(actor, (tx) =>
        tx.query<{ id: string }>(
          `INSERT INTO public.tasks (physician_id, patient_id, patient_name, title, status)
           VALUES ($1, $2, 'Day Fixes', 'Call the lab', 'pending') RETURNING id`,
          [physicianId, patientId],
        ),
      );
      await patch(rows[0]!.id, 'patient_id = $2', [otherPatientId]);
    });

    const insertTask = (dueDate: string | null) =>
      db.withActor(actor, (tx) =>
        tx.query(
          `INSERT INTO public.tasks (physician_id, patient_id, patient_name, title, status, due_date)
           VALUES ($1, $2, 'Day Fixes', 'New task', 'pending', $3)`,
          [physicianId, patientId, dueDate],
        ),
      );

    it('cannot be inserted already overdue, but can be due today or later or undated', async () => {
      const { rows } = await db.withActor(actor, (tx) =>
        tx.query<{ today: string; yesterday: string; tomorrow: string }>(
          `SELECT public.clinic_today()::text AS today,
                  (public.clinic_today() - 1)::text AS yesterday,
                  (public.clinic_today() + 1)::text AS tomorrow`,
        ),
      );
      const { today, yesterday, tomorrow } = rows[0]!;
      await assert.rejects(insertTask(yesterday), (error: { code?: string }) => error.code === '22023');
      await assert.rejects(insertTask('2000-01-01'), (error: { code?: string }) => error.code === '22023');
      await insertTask(today);
      await insertTask(tomorrow);
      await insertTask(null);
    });

    it('cannot be born overdue through the note-review function either', async () => {
      await assert.rejects(noteWithTask('2000-01-01'), (error: { code?: string }) => error.code === '22023');
    });

    it('keeps the update-side date guard: an unchanged overdue date is fine, a new past date is not', async () => {
      const { task } = await noteWithTask('2031-06-01');
      await assert.rejects(patch(task.id, `due_date = '2000-01-01'`), (error: { code?: string }) => error.code === '22023');
    });
  });
});
