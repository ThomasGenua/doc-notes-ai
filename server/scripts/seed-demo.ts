import { randomUUID } from 'node:crypto';
import { hashPassword } from '../src/auth/password.js';
import { demoPassword } from '../src/auth/seed-passwords.js';
import { adminPool, pool, withoutActor } from '../src/db.js';

const email = (process.env.DEMO_EMAIL ?? 'demo@gptdoc.ai').trim().toLowerCase();
const password = demoPassword('DEMO_PASSWORD');

async function seedDemo(): Promise<void> {
  const encrypted = await hashPassword(password);
  await withoutActor(async (tx) => {
    const existing = await tx.query<{ id: string }>('SELECT id FROM public.users WHERE email = $1', [email]);
    const userId = existing.rows[0]?.id ?? randomUUID();
    await tx.query(
      `INSERT INTO public.users
         (id, email, encrypted_password, email_confirmed_at, user_metadata, is_active,
          professional_verification_status, professional_verified_at, professional_verification_deadline)
       VALUES ($1, $2, $3, now(), $4, true, 'verified', now(), now() + interval '100 years')
       ON CONFLICT (email) DO UPDATE SET
         encrypted_password = EXCLUDED.encrypted_password,
         email_confirmed_at = COALESCE(public.users.email_confirmed_at, now()),
         user_metadata = EXCLUDED.user_metadata,
         is_active = true,
         professional_verification_status = 'verified',
         professional_verified_at = COALESCE(public.users.professional_verified_at, now()),
         professional_verification_deadline = EXCLUDED.professional_verification_deadline`,
      [userId, email, encrypted, JSON.stringify({ full_name: 'Avery Morgan', country: 'CA', province: 'ON', specialty: 'Family Medicine', plan: 'professional' })],
    );
    const resolved = await tx.query<{ id: string }>('SELECT id FROM public.users WHERE email = $1', [email]);
    const id = resolved.rows[0].id;
    await tx.query(
      `INSERT INTO public.profiles (user_id, full_name, specialty, license_number, country, province, licensing_college)
       VALUES ($1, 'Avery Morgan', 'Family Medicine', 'DEMO-CA-001', 'CA', 'ON', 'Seeded training account')
       ON CONFLICT (user_id) DO UPDATE SET full_name = EXCLUDED.full_name, specialty = EXCLUDED.specialty,
         license_number = EXCLUDED.license_number, country = 'CA', province = 'ON', licensing_college = EXCLUDED.licensing_college`,
      [id],
    );
    await tx.query(`INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin') ON CONFLICT (user_id, role) DO NOTHING`, [id]);
    await tx.query(`INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'physician') ON CONFLICT (user_id, role) DO NOTHING`, [id]);

    const patients = [
      ['Emily', 'Johnson', '1985-03-15', ['Penicillin'], ['Type 2 diabetes', 'Hypertension'], ['Metformin 500 mg', 'Ramipril 5 mg']],
      ['Michael', 'Chen', '1972-08-22', [], ['Hyperlipidemia'], ['Atorvastatin 20 mg']],
      ['Sarah', 'Williams', '1990-11-08', ['Sulfonamides'], ['Asthma'], ['Salbutamol as needed']],
    ] as const;
    for (const [index, [first, last, dob, allergies, history, medications]] of patients.entries()) {
      let patient = await tx.query<{ id: string }>('SELECT id FROM public.patients WHERE physician_id = $1 AND first_name = $2 AND last_name = $3', [id, first, last]);
      if (!patient.rows[0]) {
        patient = await tx.query<{ id: string }>(
          `INSERT INTO public.patients (id, physician_id, first_name, last_name, date_of_birth, allergies, medical_history, current_medications)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [randomUUID(), id, first, last, dob, allergies, history, medications],
        );
      }
      const patientId = patient.rows[0].id;
      const hasNote = await tx.query('SELECT 1 FROM public.patient_notes WHERE physician_id = $1 AND patient_id = $2 LIMIT 1', [id, patientId]);
      if (!hasNote.rows[0]) await tx.query(
        `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, chief_complaint, notes, diagnosis, treatment_plan)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [randomUUID(), id, patientId, `${first} ${last}`, 'Follow-up visit', 'S: Follow-up reviewed.\nO: Patient appears well.\nA: Stable chronic condition.\nP: Continue plan and reassess.', history[0] ?? 'Preventive care', 'Continue current management and follow up.'],
      );
      const hasAppointment = await tx.query('SELECT 1 FROM public.appointments WHERE physician_id = $1 AND patient_id = $2 AND scheduled_at::date = current_date LIMIT 1', [id, patientId]);
      if (!hasAppointment.rows[0]) await tx.query(
        `INSERT INTO public.appointments (id, physician_id, patient_id, patient_name, appointment_type, scheduled_at, status)
         VALUES ($1,$2,$3,$4,'follow-up', current_date + time '09:00' + ($5 * interval '90 minutes'), $6)`,
        [randomUUID(), id, patientId, `${first} ${last}`, index, 'scheduled'],
      );
    }
  });
  console.log(`Seeded database account: ${email}`);
  console.log(`Password: ${password}`);
}

try {
  await seedDemo();
} finally {
  await pool.end();
  if (adminPool !== pool) await adminPool.end();
}
