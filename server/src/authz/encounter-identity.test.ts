import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * One encounter, one patient, checked in the row rather than in the screen.
 *
 * `patient_notes.appointment_id` and `patient_notes.patient_id` are two
 * independent foreign keys: one names a visit, the other a chart, and until
 * now nothing said they had to be the same person's. The scribe binds a
 * session to a patient before recording and a note requires a chart, so
 * through the UI they agree — but the API, a migration, a fix-up script and
 * any future feature all reach these tables, and each would have to remember.
 *
 * A note filed against another patient's visit is not a cosmetic mismatch: it
 * is the visit that gets marked complete, it is what an EMR export carries,
 * and it is what a reviewer reads to decide what happened that day.
 *
 * Requires a database, gated like the other database tests.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('encounter patient identity', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const physician = randomUUID();
  const ada = randomUUID();
  const ben = randomUUID();
  const adasVisit = randomUUID();

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`,
        [physician, `identity-${physician}@test.local`],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $3, 'Ada', 'Okoye'), ($2, $3, 'Ben', 'Larsson')`,
        [ada, ben, physician],
      );
      await tx.query(
        `INSERT INTO public.appointments (id, physician_id, patient_id, patient_name, scheduled_at, status)
         VALUES ($1, $2, $3, 'Ada Okoye', now(), 'scheduled')`,
        [adasVisit, physician, ada],
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      // Patients cannot be deleted; they are archived, and record-integrity
      // refuses a DELETE unless this is set. Used here to clean up synthetic
      // fixtures, scoped to this transaction — the rule itself is untouched.
      await tx.query(`SET LOCAL app.allow_destructive_purge = 'on'`);
      await tx.query(`DELETE FROM public.encounter_recordings WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.appointments WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.users WHERE id = $1`, [physician]);
    });
  });

  const insertNote = (patient: string, appointment: string | null) =>
    db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO public.patient_notes (physician_id, patient_id, appointment_id, patient_name, status)
         VALUES ($1, $2, $3, 'x', 'draft') RETURNING id`,
        [physician, patient, appointment],
      );
      return rows[0]!.id;
    });

  it('files a note against its own patient’s visit', async () => {
    const id = await insertNote(ada, adasVisit);
    assert.ok(id);
  });

  it('documents a walk-in with no visit at all', async () => {
    // Absent is not disagreement. Refusing this would block documenting
    // anyone who was not on the schedule.
    const id = await insertNote(ben, null);
    assert.ok(id);
  });

  it('refuses a note filed against another patient’s visit', async () => {
    await assert.rejects(
      () => insertNote(ben, adasVisit),
      /encounter_identity/,
      'a note about Ben was accepted onto Ada’s visit',
    );
  });

  it('refuses moving an existing note onto another patient', async () => {
    // The update path matters as much as the insert: a note that was filed
    // correctly must not be reassigned out from under the visit it documents.
    const id = await insertNote(ada, adasVisit);
    await assert.rejects(
      () =>
        db.withoutActor((tx) =>
          tx.query(`UPDATE public.patient_notes SET patient_id = $1 WHERE id = $2`, [ben, id]),
        ),
      /encounter_identity/,
    );
  });

  it('refuses a recording captured against another patient’s visit', async () => {
    // The same invariant one step earlier: audio is bound to a patient while
    // the encounter is still running, before any note exists.
    await assert.rejects(
      () =>
        db.withoutActor((tx) =>
          tx.query(
            `INSERT INTO public.encounter_recordings (physician_id, patient_id, appointment_id)
             VALUES ($1, $2, $3)`,
            [physician, ben, adasVisit],
          ),
        ),
      /encounter_identity/,
    );
  });

  it('says which two patients disagree', async () => {
    // The clinician has to be able to tell which one is wrong, and the client
    // recognises this prefix to say so rather than reporting a save failure.
    await assert.rejects(() => insertNote(ben, adasVisit), (err: Error) => {
      assert.match(err.message, /encounter_identity/);
      assert.match(err.message, new RegExp(ben));
      assert.match(err.message, new RegExp(ada));
      return true;
    });
  });
});
