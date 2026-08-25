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
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = $1`, [physicianId]);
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

  it('rejects invalid appointment status transitions and records history', async () => {
    const actor = { userId: physicianId, email: 'clinic-safety@test.local' };
    const start = new Date('2026-11-02T13:00:00.000Z');
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.appointments (
           physician_id, patient_id, patient_name, appointment_type,
           scheduled_at, duration_minutes, last_event_reason
         ) VALUES ($1, $2, 'Clinic Safety', 'follow-up', $3, 30, 'Booked')
         RETURNING id`,
        [physicianId, patientId, start],
      ),
    );
    const booked = rows[0];
    assert.ok(booked);
    const appointmentId = booked.id;

    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.appointments SET status = 'completed' WHERE id = $1`, [appointmentId]),
      ),
      (error: { code?: string }) => error.code === '23514',
    );

    await db.withActor(actor, (tx) =>
      tx.query(
        `UPDATE public.appointments
            SET status = 'checked-in', last_event_reason = 'Checked in'
          WHERE id = $1`,
        [appointmentId],
      ),
    );

    const { rows: events } = await db.withActor(actor, (tx) =>
      tx.query<{ event_type: string }>(
        `SELECT event_type FROM public.appointment_events
          WHERE appointment_id = $1 ORDER BY created_at`,
        [appointmentId],
      ),
    );
    assert.deepEqual(events.map((event) => event.event_type), ['created', 'checked_in']);
  });

  it('requires a named patient for vitals and keeps measurements append-only', async () => {
    const actor = { userId: physicianId, email: 'clinic-safety@test.local' };
    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(
          `INSERT INTO public.vitals (
             physician_id, patient_name, oxygen_saturation, measurement_source
           ) VALUES ($1, 'Nobody', 98, 'manual')`,
          [physicianId],
        ),
      ),
      (error: { code?: string }) => error.code === '23514',
    );

    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.vitals (
           physician_id, patient_id, patient_name, oxygen_saturation, measurement_source
         ) VALUES ($1, $2, 'Clinic Safety', 97, 'manual')
         RETURNING id`,
        [physicianId, patientId],
      ),
    );

    const original = rows[0];
    assert.ok(original);

    await assert.rejects(
      db.withActor(actor, (tx) =>
        tx.query(`UPDATE public.vitals SET oxygen_saturation = 96 WHERE id = $1`, [original.id]),
      ),
      (error: { code?: string }) => error.code === '23514',
    );

    await db.withActor(actor, (tx) =>
      tx.query(
        `INSERT INTO public.vitals (
           physician_id, patient_id, patient_name, oxygen_saturation, measurement_source,
           supersedes_id, correction_reason
         ) VALUES ($1, $2, 'Clinic Safety', 96, 'manual', $3, 'Transposed digits')`,
        [physicianId, patientId, original.id],
      ),
    );
  });

  it('files a note against a visit and completes ten non-overlapping encounters', async () => {
    const actor = { userId: physicianId, email: 'clinic-safety@test.local' };
    for (let i = 0; i < 10; i += 1) {
      const start = new Date(Date.UTC(2026, 10, 3, 13 + i, 0, 0));
      const { rows: appointments } = await db.withActor(actor, (tx) =>
        tx.query<{ id: string }>(
          `INSERT INTO public.appointments (
             physician_id, patient_id, patient_name, appointment_type,
             scheduled_at, duration_minutes, last_event_reason
           ) VALUES ($1, $2, 'Clinic Safety', 'follow-up', $3, 15, 'Booked')
           RETURNING id`,
          [physicianId, patientId, start],
        ),
      );
      const booked = appointments[0];
      assert.ok(booked);
      const appointmentId = booked.id;
      await db.withActor(actor, (tx) =>
        tx.query(
          `UPDATE public.appointments
              SET status = 'checked-in', last_event_reason = 'Checked in'
            WHERE id = $1`,
          [appointmentId],
        ),
      );
      await db.withActor(actor, (tx) =>
        tx.query(
          `UPDATE public.appointments
              SET status = 'with-provider', last_event_reason = 'Encounter started'
            WHERE id = $1`,
          [appointmentId],
        ),
      );
      await db.withActor(actor, (tx) =>
        tx.query(
          `INSERT INTO public.patient_notes (
             physician_id, patient_id, patient_name, appointment_id, status, notes
           ) VALUES ($1, $2, 'Clinic Safety', $3, 'soap_pending', 'SOAP for visit ${i + 1}')`,
          [physicianId, patientId, appointmentId],
        ),
      );
      await db.withActor(actor, (tx) =>
        tx.query(
          `UPDATE public.patient_notes
              SET status = 'approved'
            WHERE appointment_id = $1`,
          [appointmentId],
        ),
      );
      await db.withActor(actor, (tx) =>
        tx.query(
          `UPDATE public.appointments
              SET status = 'completed', last_event_reason = 'Note approved'
            WHERE id = $1`,
          [appointmentId],
        ),
      );
    }
  });
});
