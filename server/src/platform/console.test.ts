import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

/**
 * The administrator's console as the running server has it: who may open it,
 * what it shows about an account, and what it can do to one.
 *
 * Against the app exactly as index.ts builds it, with nothing added. The
 * routes that are written but not switched on (roles, organizations, OSCAR)
 * are covered by routes.test.ts, which needs an OSCAR key to run; this needs
 * only a database.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

type Json = Record<string, unknown>;
/** Who is told when a clinician gives a licence. An address that receives nothing real. */
const OWNER = 'owner@console.test';

describe('the administrator console', { skip: !HAS_DB }, () => {
  let api: Server;
  let base = '';
  let db: typeof import('../db.js');
  let issue: (typeof import('../auth/tokens.js'))['issueAccessToken'];
  let admin: { id: string; email: string; token: string };
  let outbox = '';

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.TRIAL_NOTE_LIMIT = '2';
    // Mail is written to a folder of this run's own and sent nowhere.
    outbox = await mkdtemp(join(tmpdir(), 'console-mail-'));
    process.env.MAIL_CAPTURE_DIR = outbox;
    delete process.env.RESEND_API_KEY;
    process.env.ADMIN_VERIFICATION_RECIPIENTS = OWNER;
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    issue = (await import('../auth/tokens.js')).issueAccessToken;
    api = createServer(buildApp());
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
    admin = await account('superadmin', 'Console Administrator');
  });

  after(async () => {
    api?.closeAllConnections();
    if (api) await new Promise<void>((resolve) => api.close(() => resolve()));
    await db?.pool?.end();
    await db?.adminPool?.end();
  });

  async function account(role: 'doctor' | 'superadmin', name: string) {
    const id = randomUUID();
    const email = `console-${id}@test.local`;
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at, is_active, platform_role, user_metadata)
         VALUES ($1, $2, now(), true, $3, $4::jsonb)`,
        [id, email, role, JSON.stringify({ full_name: name })],
      );
      await tx.query(
        `INSERT INTO public.profiles (user_id, full_name, license_number, licensing_college, province, country)
         VALUES ($1, $2, $3, 'CPSO', 'ON', 'CA')`,
        [id, name, `LIC-${id.slice(0, 8)}`],
      );
    });
    return { id, email, token: await issue({ userId: id, email }) };
  }

  const call = (path: string, token?: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) },
    });
  const change = (path: string, body: unknown, token = admin.token) => call(path, token, { method: 'PATCH', body: JSON.stringify(body) });
  const user = async (id: string) => ((await (await call(`/admin/users/${id}`, admin.token)).json()) as { user: Json }).user;
  const audit = async () => ((await (await call('/admin/audit?pageSize=100', admin.token)).json()) as { events: Json[] }).events;

  /** Mail written for an address that mentions `about`, waiting for it when asked to. */
  async function mailTo(to: string, about: string, waitMs = 0): Promise<Array<{ to: string; subject: string; text: string }>> {
    const deadline = Date.now() + waitMs;
    for (;;) {
      const found: Array<{ to: string; subject: string; text: string }> = [];
      for (const file of await readdir(outbox)) {
        const mail = JSON.parse(await readFile(join(outbox, file), 'utf8')) as { to: string; subject: string; text: string };
        if (mail.to === to && mail.text.includes(about)) found.push(mail);
      }
      if (found.length > 0 || Date.now() >= deadline) return found;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  it('is closed to everyone but an active administrator, checked on every request', async () => {
    const doctor = await account('doctor', 'Ordinary Doctor');
    for (const path of ['/admin/session', '/admin/dashboard', '/admin/users', '/admin/verifications', '/admin/subscriptions', '/admin/clinics', '/admin/system', '/admin/audit']) {
      assert.equal((await call(path)).status, 401, path);
      const refused = await call(path, doctor.token);
      assert.equal(refused.status, 403, path);
      assert.equal(((await refused.json()) as Json).code, 'admin_forbidden', path);
      assert.equal((await call(path, admin.token)).status, 200, path);
    }
    const attempt = await change(`/admin/users/${admin.id}/status`, { active: false, reason: 'Not mine to decide' }, doctor.token);
    assert.equal(attempt.status, 403);

    // The role is read from the database each time, not from the token.
    const second = await account('superadmin', 'Second Administrator');
    assert.equal((await call('/admin/session', second.token)).status, 200);
    await db.adminPool.query(`UPDATE public.users SET platform_role = 'doctor' WHERE id = $1`, [second.id]);
    assert.equal((await call('/admin/session', second.token)).status, 403);
  });

  it('shows who signed up, with the licence they gave and what their account may do', async () => {
    const fresh = await account('doctor', 'Fresh Signup');
    const paying = await account('doctor', 'Paying Subscriber');
    const lapsed = await account('doctor', 'Lapsed Subscriber');
    const usedUp = await account('doctor', 'Used The Free Notes');
    await db.adminPool.query(
      `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status) VALUES ($1, 'pro_yearly', 'active'), ($2, 'pro_monthly', 'canceled')`,
      [paying.id, lapsed.id],
    );
    await db.adminPool.query(
      `INSERT INTO public.gptdoc_usage_events (user_id, plan_key, usage_type, units, status, consumed_at)
       VALUES ($1, 'trial', 'ai_note', 2, 'consumed', now())`,
      [usedUp.id],
    );

    const listed = await call(`/admin/users?search=${encodeURIComponent(fresh.email)}`, admin.token);
    const [row] = ((await listed.json()) as { users: Json[] }).users;
    assert.equal(row?.id, fresh.id);
    assert.equal(row?.name, 'Fresh Signup');
    assert.equal(row?.license_number, `LIC-${fresh.id.slice(0, 8)}`);
    assert.equal(row?.professional_verification_status, 'pending');
    assert.deepEqual(
      [row?.access_level, row?.access_reason, row?.trial_notes_used, row?.trial_note_limit],
      ['full', 'trial', 0, 2],
    );

    assert.deepEqual([(await user(paying.id)).access_level, (await user(paying.id)).access_reason], ['full', 'subscription']);
    assert.deepEqual([(await user(lapsed.id)).access_level, (await user(lapsed.id)).access_reason], ['read_only', 'lapsed']);
    const spent = await user(usedUp.id);
    assert.deepEqual([spent.access_level, spent.access_reason, spent.trial_notes_used], ['finishing', 'trial_ended', 2]);
    assert.ok(spent.trial_finish_until);

    // The same answer on the subscriptions page, for every account and not only subscribers.
    const subscriptions = ((await (await call('/admin/subscriptions?pageSize=100', admin.token)).json()) as { subscriptions: Json[] }).subscriptions;
    const of = (id: string) => subscriptions.find((entry) => entry.user_id === id);
    assert.equal(of(paying.id)?.access_reason, 'subscription');
    assert.equal(of(paying.id)?.plan_key, 'pro_yearly');
    assert.equal(of(fresh.id)?.access_reason, 'trial');
    assert.equal(of(usedUp.id)?.access_reason, 'trial_ended');

    const metrics = ((await (await call('/admin/dashboard', admin.token)).json()) as {
      metrics: { signups_last_7_days: number; never_subscribed: number; ended_subscriptions: number; pending_verifications: number };
    }).metrics;
    assert.ok(metrics.signups_last_7_days >= 4);
    assert.ok(metrics.never_subscribed >= 2);
    assert.ok(metrics.ended_subscriptions >= 1);
    assert.ok(metrics.pending_verifications >= 4);
  });

  it('shows what each clinic pays for, and does not take its office staff for doctors without a licence', async () => {
    const owner = await account('doctor', 'Clinic Owner');
    const colleague = await account('doctor', 'Clinic Colleague');
    const desk = await account('doctor', 'Front Desk Person');
    const former = await account('doctor', 'Former Desk Person');
    // As sign-up leaves a receptionist: no licence, no setup.
    await db.adminPool.query('UPDATE public.profiles SET license_number = NULL WHERE user_id = ANY($1::uuid[])', [[desk.id, former.id]]);
    const noNumber = async () => ((await (await call('/admin/verifications?status=no_number&pageSize=100', admin.token)).json()) as { verifications: Json[] }).verifications.map((entry) => entry.id);
    assert.deepEqual([(await noNumber()).includes(desk.id), (await user(desk.id)).office_staff], [true, false]);

    const practiceId = randomUUID();
    await db.adminPool.query(`INSERT INTO public.practices (id, name, country) VALUES ($1, 'Console Clinic', 'CA')`, [practiceId]);
    const members: Array<[string, string, boolean]> = [[owner.id, 'owner', true], [colleague.id, 'provider', true], [desk.id, 'staff', true], [former.id, 'staff', false]];
    for (const [i, [who, role, active]] of members.entries()) {
      await db.adminPool.query(
        `INSERT INTO public.practice_members (practice_id, user_id, role, is_active, joined_at) VALUES ($1, $2, $3, $4, now() - make_interval(days => $5))`,
        [practiceId, who, role, active, 10 - i],
      );
    }
    await db.adminPool.query(
      `INSERT INTO public.practice_subscriptions (practice_id, seats, status, stripe_customer_id, current_period_end) VALUES ($1, 3, 'active', $2, now() + interval '20 days')`,
      [practiceId, `cus_console_${practiceId}`],
    );
    await db.adminPool.query(
      `INSERT INTO public.practice_staff_subscriptions (practice_id, seats, status, current_period_start) VALUES ($1, 2, 'past_due', now())`,
      [practiceId],
    );

    const { clinics } = (await (await call('/admin/clinics?pageSize=100', admin.token)).json()) as { clinics: Json[] };
    const row = clinics.find((clinic) => clinic.id === practiceId);
    assert.deepEqual(
      [row?.name, row?.owner_email, row?.owner_name, row?.clinicians, row?.office_staff, row?.stripe_customer_id],
      ['Console Clinic', owner.email, 'Clinic Owner', 2, 1, `cus_console_${practiceId}`],
    );
    assert.deepEqual([row?.clinic_status, row?.clinic_seats, row?.staff_status, row?.staff_seats], ['active', 3, 'past_due', 2]);
    const { metrics } = (await (await call('/admin/dashboard', admin.token)).json()) as {
      metrics: { paying_clinics: number; clinician_seats: number; staff_seats: number; past_due_clinic_plans: number };
    };
    assert.ok(metrics.paying_clinics >= 1 && metrics.clinician_seats >= 3 && metrics.staff_seats >= 2 && metrics.past_due_clinic_plans >= 1);

    // Office staff, now and before, are not waiting for a licence they never had. The clinicians are not office staff.
    const waiting = await noNumber();
    assert.deepEqual([waiting.includes(desk.id), waiting.includes(former.id)], [false, false]);
    assert.deepEqual([(await user(desk.id)).office_staff, (await user(former.id)).office_staff], [true, true]);
    assert.deepEqual([(await user(owner.id)).office_staff, (await user(colleague.id)).office_staff], [false, false]);
    // One who gives a licence is a clinician to check, whatever else they are.
    await db.adminPool.query(`UPDATE public.profiles SET license_number = 'CPSO-31' WHERE user_id = $1`, [desk.id]);
    assert.equal((await user(desk.id)).office_staff, false);
  });

  it('says why a Stripe event could not be applied, in the code it was recorded with', async () => {
    const eventId = `evt_console_${randomUUID()}`;
    await db.adminPool.query(
      `INSERT INTO public.stripe_webhook_events (event_id, event_type, status, last_error, received_at, processed_at)
       VALUES ($1, 'customer.subscription.updated', 'failed', 'unknown_price', now(), now())`,
      [eventId],
    );
    const { stripeWebhooks } = (await (await call('/admin/system?pageSize=100', admin.token)).json()) as { stripeWebhooks: Json[] };
    const event = stripeWebhooks.find((entry) => entry.event_id === eventId);
    assert.deepEqual([event?.has_error, event?.reason], [true, 'unknown_price']);
    const { recentSystemIssues } = (await (await call('/admin/dashboard', admin.token)).json()) as { recentSystemIssues: Json[] };
    assert.ok(recentSystemIssues.some((issue) => issue.source === 'stripe' && issue.reason === 'unknown_price'));
  });

  it('verifies a licence, asks for more, or rejects it, and records who decided', async () => {
    const doctor = await account('doctor', 'Awaiting Verification');
    const pending = ((await (await call('/admin/verifications?status=pending&pageSize=100', admin.token)).json()) as { verifications: Json[] }).verifications;
    assert.ok(pending.some((entry) => entry.id === doctor.id && entry.license_number === `LIC-${doctor.id.slice(0, 8)}`));

    const verified = await change(`/admin/users/${doctor.id}/professional-verification`, { status: 'verified', reason: 'Matches the CPSO register.' });
    assert.equal(verified.status, 200);
    const after = await user(doctor.id);
    assert.equal(after.professional_verification_status, 'verified');
    assert.ok(after.professional_verified_at);
    assert.equal(after.professional_verification_notes, 'Matches the CPSO register.');

    // Rejecting a licence does not, by itself, stop the account. Suspending does.
    assert.equal((await change(`/admin/users/${doctor.id}/professional-verification`, { status: 'rejected', reason: 'Number not on the register.' })).status, 200);
    assert.equal((await call('/billing/status', doctor.token)).status, 200);

    const events = await audit();
    const mine = events.filter((event) => event.target_id === doctor.id).map((event) => event.event_type);
    assert.deepEqual(mine.sort(), ['DOCTOR_VERIFICATION_REJECTED', 'DOCTOR_VERIFIED']);
    const recorded = events.find((event) => event.target_id === doctor.id && event.event_type === 'DOCTOR_VERIFIED')!;
    assert.equal(recorded.actor_email, admin.email);
    assert.equal(recorded.target_email, doctor.email);
    // With the number that was checked.
    assert.deepEqual(recorded.detail, { from: 'pending', to: 'verified', licence: `LIC-${doctor.id.slice(0, 8)}` });

    // A reason is required, and an unknown status or account is refused as the caller's mistake.
    assert.equal((await change(`/admin/users/${doctor.id}/professional-verification`, { status: 'verified', reason: '' })).status, 400);
    assert.equal((await change(`/admin/users/${doctor.id}/professional-verification`, { status: 'approved', reason: 'ok then' })).status, 400);
    assert.equal((await change('/admin/users/not-an-id/professional-verification', { status: 'verified', reason: 'ok then' })).status, 400);
    assert.equal((await change(`/admin/users/${randomUUID()}/professional-verification`, { status: 'verified', reason: 'ok then' })).status, 404);
  });

  it('keeps "verified" tied to the number that was checked', async () => {
    const doctor = await account('doctor', 'Changes Their Number');
    const original = `LIC-${doctor.id.slice(0, 8)}`;
    assert.equal((await user(doctor.id)).last_verified_license_number, null);
    assert.equal((await change(`/admin/users/${doctor.id}/professional-verification`, { status: 'verified', reason: 'On the register.' })).status, 200);
    assert.equal((await user(doctor.id)).last_verified_license_number, original);

    // The clinician edits the number in Settings. The database puts the account
    // back in the queue by itself, and the console can say what was checked before.
    await db.adminPool.query(`UPDATE public.profiles SET license_number = 'LIC-CHANGED' WHERE user_id = $1`, [doctor.id]);
    const changed = await user(doctor.id);
    assert.deepEqual(
      [changed.professional_verification_status, changed.license_number, changed.last_verified_license_number],
      ['pending', 'LIC-CHANGED', original],
    );
    const queue = ((await (await call(`/admin/verifications?status=pending&pageSize=100`, admin.token)).json()) as { verifications: Json[] }).verifications;
    const row = queue.find((entry) => entry.id === doctor.id);
    assert.deepEqual([row?.license_number, row?.last_verified_license_number], ['LIC-CHANGED', original]);
    assert.ok((await audit()).some((event) => event.target_id === doctor.id && event.event_type === 'PROFESSIONAL_CREDENTIALS_CHANGED'));

    // An account that gave no number cannot be verified: there is nothing to check.
    const blank = await account('doctor', 'Gave No Number');
    await db.adminPool.query(`UPDATE public.profiles SET license_number = '  ' WHERE user_id = $1`, [blank.id]);
    const refused = await change(`/admin/users/${blank.id}/professional-verification`, { status: 'verified', reason: 'Known to me.' });
    assert.equal(refused.status, 409);
    assert.equal(((await refused.json()) as Json).code, 'no_licence_on_file');
    assert.equal((await user(blank.id)).professional_verification_status, 'pending');

    // The queue is what there is to do: waiting accounts with a number. One
    // that gave none is listed apart, and counted apart, so it does not sit
    // in "to review" for ever with nothing to review.
    const listed = async (status: string) =>
      ((await (await call(`/admin/verifications?${status ? `status=${status}&` : ''}pageSize=100`, admin.token)).json()) as { verifications: Json[] })
        .verifications.map((entry) => entry.id);
    const other = await account('doctor', 'Has A Number');
    assert.deepEqual([(await listed('no_number')).includes(blank.id), (await listed('no_number')).includes(other.id)], [true, false]);
    assert.deepEqual([(await listed('to_review')).includes(blank.id), (await listed('to_review')).includes(other.id)], [false, true]);
    assert.deepEqual([(await listed('')).includes(blank.id), (await listed('')).includes(other.id)], [false, true]);
    assert.deepEqual([(await listed('pending')).includes(blank.id), (await listed('pending')).includes(other.id)], [true, true]);
    const counts = ((await (await call('/admin/dashboard', admin.token)).json()) as { metrics: { pending_verifications: number; no_licence_number: number } }).metrics;
    assert.ok(counts.no_licence_number >= 1);
    // Other suites register doctors concurrently. Measure the exact change
    // in the dashboard's query against one stable snapshot of those accounts.
    const { dashboardMetrics } = await import('./routes.js');
    const tx = await db.adminPool.connect();
    try {
      await tx.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      const before = (await dashboardMetrics(tx)).rows[0]!;
      await tx.query(`UPDATE public.profiles SET license_number = 'CPSO-77' WHERE user_id = $1`, [blank.id]);
      const after = (await dashboardMetrics(tx)).rows[0]!;
      assert.deepEqual(
        [after.no_licence_number, after.pending_verifications],
        [before.no_licence_number - 1, before.pending_verifications + 1],
      );
    } finally {
      await tx.query('ROLLBACK');
      tx.release();
    }
    await db.adminPool.query(`UPDATE public.profiles SET license_number = NULL WHERE user_id = $1`, [blank.id]);
    // It can still be asked for one.
    assert.equal((await change(`/admin/users/${blank.id}/professional-verification`, { status: 'needs_more_information', reason: 'Please add your CPSO number.' })).status, 200);
  });

  it('reads the province from where setup saves it, and tells the owner once about a new licence', async () => {
    // As sign-up leaves an account: a row and nothing else. Setup writes the rest.
    const id = randomUUID();
    const email = `console-${id}@test.local`;
    await db.withoutActor((tx) => tx.query(
      `INSERT INTO public.users (id, email, email_confirmed_at, user_metadata) VALUES ($1, $2, now(), $3::jsonb)`,
      [id, email, JSON.stringify({ full_name: 'Through Setup', country: 'CA', province: 'BC' })],
    ));
    const token = await issue({ userId: id, email });
    const setup = () => call('/rpc/complete_scribe_setup', token, {
      method: 'POST',
      body: JSON.stringify({
        p_full_name: 'Through Setup', p_country: 'CA', p_license: 'CPSBC-40404', p_practice_name: '',
        p_clinic_time_zone: 'America/Vancouver', p_note_length: 'brief', p_note_format: 'bullets', p_note_organization: 'soap',
      }),
    });
    assert.equal((await setup()).status, 200);

    const shown = await user(id);
    assert.deepEqual([shown.license_number, shown.province, shown.country], ['CPSBC-40404', 'BC', 'CA']);

    const [mail] = await mailTo(OWNER, email, 5_000);
    assert.ok(mail, 'the owner was not told');
    assert.match(mail.text, /\/admin\b/);
    // The number is read in the console, behind a sign-in, and not in a mailbox.
    assert.equal(mail.text.includes('CPSBC-40404'), false);

    // Saving setup again, or a retry of the same request, is not a second mail.
    assert.equal((await setup()).status, 200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal((await mailTo(OWNER, email)).length, 1);
  });

  it('suspends an account at once, with a reason, and restores it', async () => {
    const doctor = await account('doctor', 'To Be Suspended');
    assert.equal((await call('/billing/status', doctor.token)).status, 200);

    const suspended = await change(`/admin/users/${doctor.id}/status`, { active: false, reason: 'Licence under review by the College.' });
    assert.equal(suspended.status, 200);
    // The token the doctor already holds stops working on the next request.
    const refused = await call('/billing/status', doctor.token);
    assert.equal(refused.status, 403);
    assert.equal(((await refused.json()) as Json).code, 'account_inactive');
    assert.equal((await user(doctor.id)).is_active, false);
    assert.equal((await user(doctor.id)).professional_verification_notes, 'Licence under review by the College.');
    // The doctor is told why, at the account's address.
    const [told] = await mailTo(doctor.email, 'Licence under review by the College.', 5_000);
    assert.ok(told, 'the doctor was not told');

    assert.equal((await change(`/admin/users/${doctor.id}/status`, { active: true, reason: 'Review closed.' })).status, 200);
    // Signed in again: the token from before the suspension ended with it.
    assert.equal((await call('/billing/status', await issue({ userId: doctor.id, email: doctor.email }))).status, 200);
    assert.equal((await user(doctor.id)).professional_verification_status, 'pending');

    const mine = (await audit()).filter((event) => event.target_id === doctor.id).map((event) => event.event_type);
    assert.deepEqual(mine.sort(), ['ACCOUNT_REACTIVATED', 'ACCOUNT_SUSPENDED']);
  });

  it('will not let an administrator lock the console from the inside', async () => {
    const own = await change(`/admin/users/${admin.id}/status`, { active: false, reason: 'A mistake.' });
    assert.equal(own.status, 409);
    const other = await account('superadmin', 'Another Administrator');
    assert.equal((await change(`/admin/users/${other.id}/status`, { active: false, reason: 'Not this way.' })).status, 409);
    assert.equal((await change(`/admin/users/${admin.id}/status`, { active: false, reason: 'x' })).status, 400);
    assert.equal((await call('/admin/session', admin.token)).status, 200);
  });

  it('offers nothing that is not switched on, and nothing about a patient', async () => {
    const post = (path: string) => call(path, admin.token, { method: 'POST', body: '{}' });
    assert.equal((await call('/admin/organizations', admin.token)).status, 404);
    assert.equal((await post('/admin/organizations')).status, 404);
    assert.equal((await post('/admin/organizations/clear')).status, 404);
    assert.equal((await call('/admin/integrations', admin.token)).status, 404);
    assert.equal((await post('/admin/admins')).status, 404);
    assert.equal((await change(`/admin/users/${admin.id}/role`, { role: 'doctor' })).status, 404);

    // Account and billing metadata only. Nothing clinical has a column here.
    const anyone = await account('doctor', 'Account Facts Only');
    const detail = (await (await call(`/admin/users/${anyone.id}`, admin.token)).json()) as { user: Json };
    const shown = JSON.stringify(detail);
    for (const word of ['patient', 'transcript', 'diagnosis', 'chief_complaint']) {
      assert.equal(shown.toLowerCase().includes(word), false, word);
    }
    // Named columns only: not the account's whole metadata, whatever a sign-in provider put there.
    assert.equal('user_metadata' in detail.user, false);
    assert.equal('encrypted_password' in detail.user, false);
  });
});
