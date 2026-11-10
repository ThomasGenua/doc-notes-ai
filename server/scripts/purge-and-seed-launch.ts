/**
 * Wipe all users + dependent clinical/auth rows, then seed:
 * - gptdocadmin@gptdoc.ai (sole platform superadmin)
 * - thomas@oodler.ca (verified doctor + active subscription + demo clinical data)
 * Local launch helper. Set ADMIN_PASSWORD and DEMO_PASSWORD (the doctor's) in the
 * environment: the passwords are not kept in the repository.
 *
 * This deletes every account and every clinical record. It runs only when
 * CONFIRM_PURGE_DATABASE names the database it is connected to, so a production
 * connection string left in a shell cannot empty that database by accident.
 */
import { randomUUID } from 'node:crypto';
import { hashPassword } from '../src/auth/password.js';
import { passwordFromEnvironment } from '../src/auth/seed-passwords.js';
import { adminPool, pool, withoutActor } from '../src/db.js';

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL ?? 'gptdocadmin@gptdoc.ai').trim().toLowerCase();
const ADMIN_PASSWORD = passwordFromEnvironment('ADMIN_PASSWORD');
const DOCTOR_EMAIL = (process.env.DEMO_EMAIL ?? 'thomas@oodler.ca').trim().toLowerCase();
const DOCTOR_PASSWORD = passwordFromEnvironment('DEMO_PASSWORD');

async function wipeUsers(): Promise<{ before: number }> {
  return withoutActor(async (tx) => {
    await tx.query("SELECT set_config('app.allow_destructive_purge', 'on', true)");
    const before = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM public.users')).rows[0].n;

    // Child tables that reference users (physician_id / user_id / actor). Order mostly doesn't matter
    // once we delete dependents before users; use DELETE rather than TRUNCATE to keep schema.
    const childDeletes = [
      `DELETE FROM public.refresh_tokens`,
      `DELETE FROM public.one_time_tokens`,
      `DELETE FROM public.login_attempts`,
      `DELETE FROM public.onboarding_progress`,
      `DELETE FROM public.gptdoc_usage_events`,
      `DELETE FROM public.gptdoc_admin_notification_ledger`,
      `DELETE FROM public.gptdoc_subscriptions`,
      `DELETE FROM public.platform_audit_events`,
      `DELETE FROM public.oscar_sync_events`,
      `DELETE FROM public.oscar_oauth_transactions`,
      `DELETE FROM public.oscar_provider_connections`,
      `DELETE FROM public.oscar_note_syncs`,
      `DELETE FROM public.oscar_consultation_links`,
      `DELETE FROM public.oscar_integration_settings`,
      `DELETE FROM public.note_drafts`,
      `DELETE FROM public.patient_notes`,
      `DELETE FROM public.appointments`,
      `DELETE FROM public.prescriptions`,
      `DELETE FROM public.encounter_recordings`,
      `DELETE FROM public.emr_handoff_events`,
      `DELETE FROM public.emr_handoffs`,
      `DELETE FROM public.patients`,
      `DELETE FROM public.chat_conversations`,
      `DELETE FROM public.intake_forms`,
      `DELETE FROM public.letter_templates`,
      `DELETE FROM public.saved_searches`,
      `DELETE FROM public.vaccine_lots`,
      `DELETE FROM public.behavioral_screenings`,
      `DELETE FROM public.bhm_caseload`,
      `DELETE FROM public.education_assignments`,
      `DELETE FROM public.fhir_subscription_deliveries`,
      `DELETE FROM public.fhir_subscriptions`,
      `DELETE FROM public.hl7_message_log`,
      `DELETE FROM public.patient_ai_consent_events`,
      `DELETE FROM public.pgx_panels`,
      `DELETE FROM public.pilot_metric_events`,
      `DELETE FROM public.psych_consult_reviews`,
      `DELETE FROM public.rpm_enrollments`,
      `DELETE FROM public.sdoh_referrals`,
      `DELETE FROM public.sdoh_screenings`,
      `DELETE FROM public.user_roles`,
      `DELETE FROM public.profiles`,
      `DELETE FROM public.practice_members`,
    ];

    for (const sql of childDeletes) {
      try {
        const r = await tx.query(sql);
        console.log(`${sql.slice(0, 60)}... -> ${r.rowCount ?? 0}`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // Table may not exist in this schema
        if (/does not exist/i.test(message)) {
          console.log(`skip missing: ${sql}`);
          continue;
        }
        throw err;
      }
    }

    // Null out optional actor refs on integrations before deleting users
    try {
      await tx.query(`UPDATE public.oscar_integrations SET configured_by = NULL WHERE configured_by IS NOT NULL`);
    } catch { /* optional */ }

    const delUsers = await tx.query(`DELETE FROM public.users`);
    console.log(`deleted users: ${delUsers.rowCount ?? 0}`);
    return { before };
  });
}

async function seedAdmin(passwordHash: string): Promise<string> {
  return withoutActor(async (tx) => {
    const id = randomUUID();
    await tx.query(
      `INSERT INTO public.users
         (id, email, encrypted_password, email_confirmed_at, is_active, platform_role,
          professional_verification_status, professional_verified_at, professional_verification_deadline, user_metadata)
       VALUES ($1, $2, $3, now(), true, 'superadmin', 'verified', now(), now() + interval '100 years', $4)`,
      [id, ADMIN_EMAIL, passwordHash, JSON.stringify({ full_name: 'GPTDoc Admin', country: 'CA' })],
    );
    await tx.query(
      `INSERT INTO public.profiles (user_id, full_name, specialty, license_number, country, province, licensing_college)
       VALUES ($1, 'GPTDoc Admin', 'Administration', 'PLATFORM-ADMIN', 'CA', 'ON', 'N/A')
       ON CONFLICT (user_id) DO NOTHING`,
      [id],
    );
    try {
      await tx.query(`INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin') ON CONFLICT DO NOTHING`, [id]);
    } catch { /* optional */ }
    await tx.query(
      `INSERT INTO public.gptdoc_subscriptions (user_id, status, plan_key)
       VALUES ($1, 'active', 'pro_monthly')
       ON CONFLICT (user_id) DO UPDATE SET status='active', plan_key='pro_monthly'`,
      [id],
    );
    return id;
  });
}

async function seedDoctor(passwordHash: string): Promise<string> {
  return withoutActor(async (tx) => {
    const id = randomUUID();
    const meta = {
      full_name: 'Thomas Genua',
      country: 'CA',
      province: 'ON',
      specialty: 'Family Medicine',
      plan: 'professional',
    };
    await tx.query(
      `INSERT INTO public.users
         (id, email, encrypted_password, email_confirmed_at, user_metadata, is_active, platform_role,
          professional_verification_status, professional_verified_at, professional_verification_deadline, professional_verification_notes)
       VALUES ($1, $2, $3, now(), $4, true, 'doctor', 'verified', now(), now() + interval '100 years', $5)`,
      [id, DOCTOR_EMAIL, passwordHash, JSON.stringify(meta), 'Seeded verified demo doctor'],
    );
    await tx.query(
      `INSERT INTO public.profiles (user_id, full_name, specialty, license_number, country, province, licensing_college)
       VALUES ($1, 'Thomas Genua', 'Family Medicine', 'ON-DEMO-001', 'CA', 'ON', 'College of Physicians and Surgeons of Ontario')
       ON CONFLICT (user_id) DO UPDATE SET
         full_name = EXCLUDED.full_name,
         specialty = EXCLUDED.specialty,
         license_number = EXCLUDED.license_number,
         country = EXCLUDED.country,
         province = EXCLUDED.province,
         licensing_college = EXCLUDED.licensing_college`,
      [id],
    );
    try {
      await tx.query(`INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'physician') ON CONFLICT DO NOTHING`, [id]);
    } catch { /* optional */ }
    await tx.query(
      `INSERT INTO public.gptdoc_subscriptions (user_id, status, plan_key)
       VALUES ($1, 'active', 'pro_monthly')
       ON CONFLICT (user_id) DO UPDATE SET status='active', plan_key='pro_monthly', updated_at=now()`,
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
        [
          randomUUID(), id, patientId, `${first} ${last}`, 'Follow-up visit',
          'S: Follow-up reviewed.\nO: Patient appears well.\nA: Stable chronic condition.\nP: Continue plan and reassess.',
          history[0] ?? 'Preventive care', 'Continue current management and follow up.',
        ],
      );
      await tx.query(
        `INSERT INTO public.appointments (id, physician_id, patient_id, patient_name, appointment_type, scheduled_at, status)
         VALUES ($1,$2,$3,$4,'follow-up', current_date + time '09:00' + ($5 * interval '90 minutes'), 'scheduled')`,
        [randomUUID(), id, patientId, `${first} ${last}`, index],
      );
    }
    return id;
  });
}

async function main() {
  const database = (await adminPool.query<{ name: string }>('SELECT current_database() AS name')).rows[0].name;
  if (process.env.CONFIRM_PURGE_DATABASE !== database) {
    throw new Error(`Refusing to purge. This would delete every account and clinical record in "${database}". Set CONFIRM_PURGE_DATABASE=${database} to do that.`);
  }
  console.log('Wiping users…');
  const { before } = await wipeUsers();
  console.log(`users before wipe: ${before}`);

  const adminHash = await hashPassword(ADMIN_PASSWORD);
  const doctorHash = await hashPassword(DOCTOR_PASSWORD);
  const adminId = await seedAdmin(adminHash);
  const doctorId = await seedDoctor(doctorHash);

  const check = await pool.query(
    `SELECT email, platform_role, professional_verification_status, is_active,
            email_confirmed_at IS NOT NULL AS email_verified,
            (SELECT status FROM public.gptdoc_subscriptions s WHERE s.user_id = u.id) AS sub_status,
            (SELECT plan_key FROM public.gptdoc_subscriptions s WHERE s.user_id = u.id) AS plan_key
       FROM public.users u ORDER BY platform_role DESC, email`,
  );
  console.table(check.rows);
  console.log(`seeded admin=${adminId} doctor=${doctorId}`);
  console.log(`accounts: ${ADMIN_EMAIL} (superadmin), ${DOCTOR_EMAIL} (verified doctor)`);
}

try {
  await main();
} finally {
  await pool.end();
  if (adminPool !== pool) await adminPool.end();
}
