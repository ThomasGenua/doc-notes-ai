/**
 * Seeds the platform admin and the first doctor into an empty database.
 * Set ADMIN_EMAIL, ADMIN_PASSWORD, DEMO_EMAIL and DEMO_PASSWORD (the doctor's)
 * in the environment: the accounts and passwords are not kept in the repository.
 */
import { randomUUID } from 'node:crypto';
import { hashPassword } from '../src/auth/password.js';
import { emailFromEnvironment, passwordFromEnvironment } from '../src/auth/seed-passwords.js';
import { adminPool, pool, withoutActor } from '../src/db.js';

const ADMIN_EMAIL = emailFromEnvironment('ADMIN_EMAIL');
const ADMIN_PASSWORD = passwordFromEnvironment('ADMIN_PASSWORD');
const DOCTOR_EMAIL = emailFromEnvironment('DEMO_EMAIL');
const DOCTOR_PASSWORD = passwordFromEnvironment('DEMO_PASSWORD');

async function seed() {
  const n = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM public.users')).rows[0].n;
  console.log('users before seed', n);
  if (n > 0) throw new Error('Expected empty users table before seed');

  const adminHash = await hashPassword(ADMIN_PASSWORD);
  const doctorHash = await hashPassword(DOCTOR_PASSWORD);

  await withoutActor(async (tx) => {
    const adminId = randomUUID();
    await tx.query(
      `INSERT INTO public.users
         (id, email, encrypted_password, email_confirmed_at, is_active, platform_role,
          professional_verification_status, professional_verified_at, professional_verification_deadline, user_metadata)
       VALUES ($1, $2, $3, now(), true, 'superadmin', 'verified', now(), now() + interval '100 years', $4)`,
      [adminId, ADMIN_EMAIL, adminHash, JSON.stringify({ full_name: 'GPTDoc Admin', country: 'CA' })],
    );
    await tx.query(
      `INSERT INTO public.profiles (user_id, full_name, specialty, license_number, country, province, licensing_college)
       VALUES ($1, 'GPTDoc Admin', 'Administration', 'PLATFORM-ADMIN', 'CA', 'ON', 'N/A')`,
      [adminId],
    );
    try { await tx.query(`INSERT INTO public.user_roles (user_id, role) VALUES ($1,'admin') ON CONFLICT DO NOTHING`, [adminId]); } catch {}
    await tx.query(
      `INSERT INTO public.gptdoc_subscriptions (user_id, status, plan_key)
       VALUES ($1,'active','pro_monthly') ON CONFLICT (user_id) DO UPDATE SET status='active', plan_key='pro_monthly'`,
      [adminId],
    );

    const id = randomUUID();
    await tx.query(
      `INSERT INTO public.users
         (id, email, encrypted_password, email_confirmed_at, user_metadata, is_active, platform_role,
          professional_verification_status, professional_verified_at, professional_verification_deadline, professional_verification_notes)
       VALUES ($1,$2,$3,now(),$4,true,'doctor','verified',now(), now() + interval '100 years', $5)`,
      [id, DOCTOR_EMAIL, doctorHash, JSON.stringify({ full_name: 'Thomas Genua', country: 'CA', province: 'ON', specialty: 'Family Medicine', plan: 'professional' }), 'Seeded verified demo doctor'],
    );
    await tx.query(
      `INSERT INTO public.profiles (user_id, full_name, specialty, license_number, country, province, licensing_college)
       VALUES ($1,'Thomas Genua','Family Medicine','ON-DEMO-001','CA','ON','College of Physicians and Surgeons of Ontario')`,
      [id],
    );
    try { await tx.query(`INSERT INTO public.user_roles (user_id, role) VALUES ($1,'physician') ON CONFLICT DO NOTHING`, [id]); } catch {}
    await tx.query(
      `INSERT INTO public.gptdoc_subscriptions (user_id, status, plan_key)
       VALUES ($1,'active','pro_monthly') ON CONFLICT (user_id) DO UPDATE SET status='active', plan_key='pro_monthly'`,
      [id],
    );

    const patients = [
      ['Emily', 'Johnson', '1985-03-15', ['Penicillin'], ['Type 2 diabetes', 'Hypertension'], ['Metformin 500 mg', 'Ramipril 5 mg']],
      ['Michael', 'Chen', '1972-08-22', [], ['Hyperlipidemia'], ['Atorvastatin 20 mg']],
      ['Sarah', 'Williams', '1990-11-08', ['Sulfonamides'], ['Asthma'], ['Salbutamol as needed']],
    ] as const;
    for (const [index, [first, last, dob, allergies, history, medications]] of patients.entries()) {
      const patientId = randomUUID();
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name, date_of_birth, allergies, medical_history, current_medications)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [patientId, id, first, last, dob, allergies, history, medications],
      );
      await tx.query(
        `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, chief_complaint, notes, diagnosis, treatment_plan)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [randomUUID(), id, patientId, `${first} ${last}`, 'Follow-up visit',
          'S: Follow-up reviewed.\nO: Patient appears well.\nA: Stable chronic condition.\nP: Continue plan and reassess.',
          history[0] ?? 'Preventive care', 'Continue current management and follow up.'],
      );
      await tx.query(
        `INSERT INTO public.appointments (id, physician_id, patient_id, patient_name, appointment_type, scheduled_at, status)
         VALUES ($1,$2,$3,$4,'follow-up', current_date + time '09:00' + ($5 * interval '90 minutes'), 'scheduled')`,
        [randomUUID(), id, patientId, `${first} ${last}`, index],
      );
    }
  });

  const check = await pool.query(
    `SELECT email, platform_role, professional_verification_status, is_active,
            email_confirmed_at IS NOT NULL AS email_verified,
            (SELECT status FROM public.gptdoc_subscriptions s WHERE s.user_id=u.id) AS sub_status,
            (SELECT plan_key FROM public.gptdoc_subscriptions s WHERE s.user_id=u.id) AS plan_key,
            created_at
       FROM public.users u ORDER BY platform_role DESC, email`,
  );
  console.table(check.rows);
}

try { await seed(); } finally { await pool.end(); if (adminPool !== pool) await adminPool.end(); }
