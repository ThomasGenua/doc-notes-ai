/**
 * Fixtures for the end-to-end suite.
 *
 * Two physicians, each with their own patients, because a suite with one
 * clinician cannot tell "the query is scoped correctly" from "there is only one
 * row". The isolation spec signs in as the second and asserts the first's
 * patients are not on screen — which is only meaningful if the second has
 * patients of their own, so an empty list would be a real result rather than
 * an unloaded one.
 *
 * Accounts are created through register(), the same path the signup form uses,
 * rather than by writing rows. A fixture that builds users differently from the
 * application is a fixture that can pass while signup is broken — and this
 * project has already had a bug (missing profiles row) that only appeared
 * because registration did something the schema's trigger used to do.
 *
 * Idempotent: safe to re-run against a database that already has the fixtures.
 */

import { randomUUID } from 'node:crypto';
import { register } from '../src/auth/registration.js';
import { withoutActor } from '../src/db.js';
import { CALLBACK_ACCOUNTS, FRONT_DESK_ACCOUNTS, OHIP_ACCOUNTS } from './e2e-clinics.js';

export const E2E_PASSWORD = 'e2e-Test-Password-9animals';

export const PHYSICIANS = {
  alice: { email: 'e2e.alice@example.test', fullName: 'Alice Okonkwo' },
  bob: { email: 'e2e.bob@example.test', fullName: 'Bob Trevalyan' },
} as const;

/**
 * Distinctive enough that a spec asserting on a name cannot match by accident.
 *
 * Margaret carries a documented penicillin allergy so the prescribing-safety
 * spec (e2e/prescribing-safety.spec.ts) has a real gate to exercise; Desmond
 * carries none, so the same spec can assert the gate stays quiet for a
 * patient it has no reason to fire for.
 */
export const PATIENTS = {
  alice: [
    { first: 'Margaret', last: 'Adeyemi', dob: '1962-04-11', allergies: ['Penicillin'] },
    { first: 'Desmond', last: 'Fairweather', dob: '1978-09-02', allergies: [] },
  ],
  bob: [{ first: 'Priya', last: 'Ramanathan', dob: '1985-01-23', allergies: [] }],
} as const;

/** Kept in step with ACCEPTANCE_ACCOUNTS in e2e/fixtures.ts. */
export const ACCEPTANCE_ACCOUNTS = {
  acceptance: { email: 'e2e.acceptance@example.test', fullName: 'Noor Haddad' },
  twoFactor: { email: 'e2e.twofactor@example.test', fullName: 'Tomas Ferreira' },
} as const;

/**
 * Kept in step with CONSOLE_ACCOUNTS in e2e/fixtures.ts: the operator, and a
 * clinician whose licence is waiting to be checked (admin-console.spec.ts).
 */
export const CONSOLE_ACCOUNTS = {
  owner: { email: 'e2e.owner@example.test', fullName: 'Olive Marchetti' },
  applicant: { email: 'e2e.applicant@example.test', fullName: 'Kwame Asante', licence: 'CPSO-104729' },
} as const;

export { FRONT_DESK_ACCOUNTS } from './e2e-clinics.js';

async function ensurePhysician(email: string, fullName: string): Promise<string> {
  await register(email, E2E_PASSWORD, { full_name: fullName, country: 'CA' }).catch(() => undefined);

  return withoutActor(async (tx) => {
    // register() sends a verification email and leaves the account unconfirmed.
    // There is no inbox here, so confirm it directly — the alternative is an
    // E2E suite that cannot sign in, or a login path weakened to let it.
    const { rows } = await tx.query<{ id: string }>(
      `UPDATE public.users
          SET email_confirmed_at = COALESCE(email_confirmed_at, now())
        WHERE email = $1
        RETURNING id`,
      [email],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error(`seed: ${email} was not created`);

    // register() writes the profile, but a re-run against a database where the
    // account already existed would skip it. Asserted rather than assumed
    // because the dashboard greets the clinician by name and a missing profile
    // is exactly the shape of the bug the E2E suite exists to catch.
    await tx.query(
      `INSERT INTO public.profiles (user_id, full_name) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET full_name = EXCLUDED.full_name`,
      [id, fullName],
    );

    return id;
  });
}

/** The clinical API requires an active paid plan. These accounts are the suite, not Stripe customers. */
async function ensureSubscription(userId: string): Promise<void> {
  await withoutActor((tx) => tx.query(
    `INSERT INTO public.gptdoc_subscriptions
       (user_id, plan_key, status, current_period_start, current_period_end)
     VALUES ($1, 'pro_monthly', 'active', now(), now() + interval '1 year')
     ON CONFLICT (user_id) DO UPDATE
       SET plan_key = 'pro_monthly',
           status = 'active',
           current_period_end = now() + interval '1 year',
           updated_at = now()`,
    [userId],
  ));
}

async function ensurePatients(
  physicianId: string,
  patients: readonly { first: string; last: string; dob: string; allergies: readonly string[] }[],
): Promise<void> {
  await withoutActor(async (tx) => {
    for (const p of patients) {
      const { rows } = await tx.query<{ id: string }>(
        `SELECT id FROM public.patients
          WHERE physician_id = $1 AND first_name = $2 AND last_name = $3`,
        [physicianId, p.first, p.last],
      );
      if (rows[0]) {
        // Re-run against a database seeded before `allergies` was added, or
        // where a previous suite archived the fixture: restore it in place
        // rather than leaving the row stale or invisible. The scribe and
        // prescribing-safety specs attach these named patients.
        await tx.query(
          `UPDATE public.patients
              SET allergies = $2,
                  archived_at = NULL,
                  archive_reason = NULL
            WHERE id = $1`,
          [rows[0].id, p.allergies],
        );
        continue;
      }

      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name, date_of_birth, allergies)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [randomUUID(), physicianId, p.first, p.last, p.dob, p.allergies],
      );
    }
  });
}

export async function seed(): Promise<{ alice: string; bob: string }> {
  const alice = await ensurePhysician(PHYSICIANS.alice.email, PHYSICIANS.alice.fullName);
  const bob = await ensurePhysician(PHYSICIANS.bob.email, PHYSICIANS.bob.fullName);
  await ensureSubscription(alice);
  await ensureSubscription(bob);

  await ensurePatients(alice, PATIENTS.alice);
  await ensurePatients(bob, PATIENTS.bob);

  // Existing clinical-workflow fixtures have deliberately skipped setup.
  // Patient count must never be the application's first-run heuristic.
  await withoutActor(async tx => {
    // Alice exercises Ontario drug coverage without a clinic membership.
    await tx.query("UPDATE public.profiles SET country = 'CA', province = 'ON' WHERE user_id = $1", [alice]);
    for (const id of [alice, bob]) await tx.query(
      `INSERT INTO public.onboarding_progress(user_id,completed)
       VALUES($1,'{"scribe_v1":{"version":1,"status":"skipped"}}')
       ON CONFLICT(user_id) DO NOTHING`, [id]);
  });
  // Accounts the pilot-acceptance specs sign in to afresh, each in a browser
  // context of its own. A fresh sign-in rather than a saved session: the
  // time-zone spec needs a context with a different timezoneId, the restart
  // spec routes its page to an API it starts itself, and a context restored
  // from alice's saved session would spend her rotating refresh token under
  // the rest of the suite. No patients — each spec makes its own.
  for (const account of Object.values(ACCEPTANCE_ACCOUNTS)) {
    const id = await ensurePhysician(account.email, account.fullName);
    await ensureSubscription(id);
    await withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.onboarding_progress(user_id,completed)
         VALUES($1,'{"scribe_v1":{"version":1,"status":"skipped"}}')
         ON CONFLICT(user_id) DO NOTHING`,
        [id],
      );
      // two-factor.spec.ts turns two-factor on. Off again on every seed, so a
      // second run (and the reseed between the two e2e passes) starts from an
      // account that signs in with a password alone.
      await tx.query(
        `UPDATE public.profiles
            SET two_factor_enabled = false, two_factor_secret = NULL, backup_codes = NULL
          WHERE user_id = $1`,
        [id],
      );
    });
  }

  // The administrator console's own two accounts. The spec verifies the
  // applicant's licence, suspends the account and restores it, so every seed
  // puts it back as sign-up and setup leave one: active, waiting, a number on
  // the profile, the province on the account, no plan (its free notes).
  const owner = await ensurePhysician(CONSOLE_ACCOUNTS.owner.email, CONSOLE_ACCOUNTS.owner.fullName);
  const applicant = await ensurePhysician(CONSOLE_ACCOUNTS.applicant.email, CONSOLE_ACCOUNTS.applicant.fullName);
  await withoutActor(async (tx) => {
    await tx.query(`UPDATE public.users SET platform_role = 'superadmin', is_active = true WHERE id = $1`, [owner]);
    await tx.query(
      `UPDATE public.profiles SET license_number = $2, country = 'CA' WHERE user_id = $1`,
      [applicant, CONSOLE_ACCOUNTS.applicant.licence],
    );
    await tx.query(
      `UPDATE public.users
          SET is_active = true,
              professional_verification_status = 'pending',
              professional_verified_at = NULL,
              professional_verification_notes = NULL,
              user_metadata = user_metadata || '{"province":"ON"}'::jsonb
        WHERE id = $1`,
      [applicant],
    );
    for (const id of [owner, applicant]) {
      await tx.query(
        `INSERT INTO public.onboarding_progress(user_id,completed)
         VALUES($1,'{"scribe_v1":{"version":1,"status":"skipped"}}')
         ON CONFLICT(user_id) DO NOTHING`,
        [id],
      );
    }
  });

  // The front desk's clinic. Put back as the spec expects it on every seed: the
  // spec books visits, registers a patient and closes the clinician's
  // schedule, so each run starts from one patient, no visits, the schedule
  // open and one paid staff seat.
  const deskClinician = await ensureDeskClinic(FRONT_DESK_ACCOUNTS);
  await ensureDeskClinic(CALLBACK_ACCOUNTS);
  await ensureDeskClinic(OHIP_ACCOUNTS);
  await ensurePatients(deskClinician, [{ ...FRONT_DESK_ACCOUNTS.patient, allergies: [] }]);
  await withoutActor(async tx => {
    // Only the original booking test needs an empty daily schedule.
    await tx.query('DELETE FROM public.appointments WHERE physician_id = $1', [deskClinician]);
    await tx.query(
      `UPDATE public.patients SET archived_at = now(), archive_reason = 'e2e reseed'
        WHERE physician_id = $1 AND archived_at IS NULL AND NOT (first_name = $2 AND last_name = $3)`,
      [deskClinician, FRONT_DESK_ACCOUNTS.patient.first, FRONT_DESK_ACCOUNTS.patient.last],
    );
  });

  // A dedicated first-login account for onboarding.spec.ts, with NO patients.
  const newcomer = await ensurePhysician('e2e.onboarding@example.test', 'Onboarding Clinician');
  await ensureSubscription(newcomer);
  await withoutActor(async tx => {
    await tx.query('DELETE FROM public.onboarding_progress WHERE user_id=$1', [newcomer]);
  });

  return { alice, bob };
}

async function ensureDeskClinic(accounts: typeof FRONT_DESK_ACCOUNTS | typeof CALLBACK_ACCOUNTS | typeof OHIP_ACCOUNTS): Promise<string> {
  const deskClinician = await ensurePhysician(accounts.clinician.email, accounts.clinician.fullName);
  const deskStaff = await ensurePhysician(accounts.staff.email, accounts.staff.fullName);
  await ensureSubscription(deskClinician);
  await withoutActor(async (tx) => {
    for (const id of [deskClinician, deskStaff]) {
      await tx.query(
        `INSERT INTO public.onboarding_progress(user_id,completed)
         VALUES($1,'{"scribe_v1":{"version":1,"status":"skipped"}}')
         ON CONFLICT(user_id) DO NOTHING`,
        [id],
      );
    }
    const practiceId = (await tx.query<{ id: string }>(
      'SELECT id FROM public.practices WHERE name = $1 AND created_by = $2',
      [accounts.practice, deskClinician],
    )).rows[0]?.id ?? randomUUID();
    await tx.query(
      `INSERT INTO public.practices (id, name, country, subdivision, created_by)
       VALUES ($1, $2, 'CA', 'ON', $3)
       ON CONFLICT (id) DO UPDATE SET country = EXCLUDED.country, subdivision = EXCLUDED.subdivision`,
      [practiceId, accounts.practice, deskClinician],
    );
    for (const [i, [id, role]] of ([[deskClinician, 'owner'], [deskStaff, 'staff']] as const).entries()) {
      await tx.query(
        `INSERT INTO public.practice_members (practice_id, user_id, role, joined_at) VALUES ($1, $2, $3, now() - make_interval(days => $4))
         ON CONFLICT (practice_id, user_id) DO UPDATE SET is_active = true, role = EXCLUDED.role`,
        [practiceId, id, role, 10 - i],
      );
    }
    await tx.query(
      `INSERT INTO public.practice_staff_subscriptions (practice_id, seats, status, current_period_start, current_period_end)
       VALUES ($1, 1, 'active', now(), now() + interval '1 year')
       ON CONFLICT (practice_id) DO UPDATE SET seats = 1, status = 'active', current_period_end = now() + interval '1 year'`,
      [practiceId],
    );
    await tx.query(
      'INSERT INTO public.practice_front_desk_access (practice_id, physician_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [practiceId, deskClinician],
    );
  });
  return deskClinician;
}

// Run directly: `tsx scripts/seed-e2e.ts`
if (process.argv[1]?.endsWith('seed-e2e.ts')) {
  const { pool } = await import('../src/db.js');
  try {
    const ids = await seed();
    console.log(`seed-e2e: alice=${ids.alice} bob=${ids.bob}`);
  } finally {
    await pool.end();
  }
}
