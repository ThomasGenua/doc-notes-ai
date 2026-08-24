import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL);

describe('clinic-day database safety', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const physicianId = randomUUID();
  const patientId = randomUUID();

  before(async () => {
    db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now())`,
        [physicianId, `clinic-safety-${physicianId}@test.local`],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Clinic', 'Safety')`,
        [patientId, physicianId],
      );
    });
  });

  after(async () => {
    await db.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.appointments WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.vitals WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.patients WHERE id = $1`, [patientId]);
      await tx.query(`DELETE FROM public.users WHERE id = $1`, [physicianId]);
    });
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });

  it('rejects impossible vitals even when the form is bypassed', async () => {
    const actor = { userId: physicianId, email: 'clinic-safety@test.local' };
    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(
          `INSERT INTO public.vitals (
             physician_id, patient_id, patient_name, oxygen_saturation, measurement_source
           ) VALUES ($1, $2, 'Clinic Safety', 120, 'manual')`,
          [physicianId, patientId],
        ),
      ),
      (error: { code?: string }) => error.code === '23514',
    );

    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(
          `INSERT INTO public.vitals (
             physician_id, patient_id, patient_name, blood_pressure_systolic
           ) VALUES ($1, $2, 'Clinic Safety', 120)`,
          [physicianId, patientId],
        ),
      ),
      (error: { code?: string }) => error.code === '23514',
    );

    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(
          `INSERT INTO public.vitals (
             physician_id, patient_id, patient_name, oxygen_saturation
           ) VALUES ($1, $2, 'Clinic Safety', 88)`,
          [physicianId, patientId],
        ),
      ),
      (error: { code?: string }) => error.code === '23514',
    );

    await db.withActor(actor, (tx) =>
      tx.query(
        `INSERT INTO public.vitals (
           physician_id, patient_id, patient_name, oxygen_saturation,
           critical_warning_acknowledged
         ) VALUES ($1, $2, 'Clinic Safety', 88, true)`,
        [physicianId, patientId],
      ),
    );
  });

  it('serializes conflicts and requires an explicit overlap override', async () => {
    const actor = { userId: physicianId, email: 'clinic-safety@test.local' };
    const start = new Date('2026-10-10T14:00:00.000Z');

    await db.withActor(actor, (tx) =>
      tx.query(
        `INSERT INTO public.appointments (
           physician_id, patient_id, patient_name, appointment_type,
           scheduled_at, duration_minutes
         ) VALUES ($1, $2, 'Clinic Safety', 'follow-up', $3, 30)`,
        [physicianId, patientId, start],
      ),
    );

    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(
          `INSERT INTO public.appointments (
             physician_id, patient_id, patient_name, appointment_type,
             scheduled_at, duration_minutes
           ) VALUES ($1, $2, 'Clinic Conflict', 'urgent', $3, 30)`,
          [physicianId, patientId, start],
        ),
      ),
      (error: { code?: string }) => error.code === '23P01',
    );

    await db.withActor(actor, (tx) =>
      tx.query(
        `INSERT INTO public.appointments (
           physician_id, patient_id, patient_name, appointment_type,
           scheduled_at, duration_minutes, overlap_override
         ) VALUES ($1, $2, 'Clinic Overbook', 'urgent', $3, 30, true)`,
        [physicianId, patientId, start],
      ),
    );
  });
});
