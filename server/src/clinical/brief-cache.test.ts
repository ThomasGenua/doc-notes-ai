import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * The cached pre-chart brief belongs to one patient.
 *
 * The cache is keyed on the appointment. The route used to read it before
 * loading the appointment, so an appointment reassigned to a different patient
 * served the previous patient's chart summary under the new patient's name — at
 * the moment the clinician was walking into the room.
 *
 * This exercises the row-level facts the fix rests on: the brief carries a
 * patient, the appointment carries a patient, and after a reassignment they no
 * longer agree. The route's own comparison is unit-tested in
 * brief-freshness.test.ts; this proves the data it compares behaves as assumed.
 *
 * Requires a database, gated like the other database tests.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('cached brief and appointment reassignment', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let freshness: typeof import('./brief-freshness.js');
  const physician = randomUUID();
  const ada = randomUUID();
  const ben = randomUUID();
  const appointment = randomUUID();

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');
    freshness = await import('./brief-freshness.js');
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`,
        [physician, `brief-${physician}@test.local`],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $3, 'Ada', 'Okoye'), ($2, $3, 'Ben', 'Larsson')`,
        [ada, ben, physician],
      );
      await tx.query(
        `INSERT INTO public.appointments (id, physician_id, patient_id, patient_name, scheduled_at, status)
         VALUES ($1, $2, $3, 'Ada Okoye', now(), 'scheduled')`,
        [appointment, physician, ada],
      );
      await tx.query(
        `INSERT INTO public.appointment_briefs (appointment_id, patient_id, physician_id, brief)
         VALUES ($1, $2, $3, 'Ada has type 2 diabetes and a pending dietitian referral.')`,
        [appointment, ada, physician],
      );
    });
  });

  after(async () => {
    if (!db) return;
    await db.withoutActor(async (tx) => {
      await tx.query(`SET LOCAL app.allow_destructive_purge = 'on'`);
      await tx.query(`DELETE FROM public.appointments WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.users WHERE id = $1`, [physician]);
    });
    await db.pool.end();
  });

  const readBrief = () =>
    db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ patient_id: string; brief: string }>(
        `SELECT patient_id, brief FROM public.appointment_briefs WHERE appointment_id = $1`,
        [appointment],
      );
      return rows[0]!;
    });

  const appointmentPatient = () =>
    db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ patient_id: string }>(
        `SELECT patient_id FROM public.appointments WHERE id = $1`,
        [appointment],
      );
      return rows[0]!.patient_id;
    });

  it('serves the cached brief while the appointment still names that patient', async () => {
    const cached = await readBrief();
    assert.equal(freshness.cacheIsForPatient(cached, await appointmentPatient()), true);
  });

  it('refuses the cached brief once the appointment is reassigned', async () => {
    // The bug: this brief describes Ada. After the reassignment the
    // appointment is Ben's, and the row is still there, still keyed on the
    // appointment, still mentioning Ada's diabetes.
    await db.withoutActor(async (tx) => {
      await tx.query(
        `UPDATE public.appointments SET patient_id = $2, patient_name = 'Ben Larsson' WHERE id = $1`,
        [appointment, ben],
      );
    });

    const cached = await readBrief();
    assert.equal(cached.patient_id, ada, 'the stored brief still belongs to the first patient');
    assert.equal(await appointmentPatient(), ben, 'the appointment now belongs to the second');
    assert.equal(
      freshness.cacheIsForPatient(cached, await appointmentPatient()),
      false,
      'a brief about Ada must not be served for Ben',
    );
  });

  it('will not store a brief with no patient', async () => {
    // Without a patient there is nothing to compare against the appointment,
    // which is the whole basis of the check above.
    await assert.rejects(
      () =>
        db.withoutActor(async (tx) => {
          await tx.query(
            `INSERT INTO public.appointment_briefs (appointment_id, physician_id, brief)
             VALUES ($1, $2, 'no patient')`,
            [appointment, physician],
          );
        }),
      /null value in column "patient_id"|not-null/i,
    );
  });
});
