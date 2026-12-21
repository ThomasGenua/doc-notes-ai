import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

/**
 * Two-factor authentication as a clinic's rule at its front desk: off until
 * the owner or an admin turns it on, then every front desk route refuses a
 * staff member without it, until they turn it on. Requires a database, gated
 * like the other route tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

type Json = Record<string, unknown>;
interface Account { id: string; email: string; token: string; name: string }
interface Roster { staff: Array<{ userId: string; twoFactor: boolean }>; requireTwoFactor: boolean }
interface Overview { practice: { covered: boolean; twoFactorNeeded: boolean }; clinicians: unknown[] }

describe('two-factor at the front desk', { skip: !HAS_DB }, () => {
  let api: Server;
  let base = '';
  let db: typeof import('../db.js');
  let issue: (typeof import('../auth/tokens.js'))['issueAccessToken'];
  let owner: Account, admin: Account, provider: Account, staff: Account, outsider: Account;
  let practiceId = '', patientId = '';
  // Ten days ahead, inside the clinic's day in Toronto and inside what the front desk may book.
  const day = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.CLINIC_TIME_ZONE = 'America/Toronto';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    issue = (await import('../auth/tokens.js')).issueAccessToken;
    api = createServer(buildApp());
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
    [owner, admin, provider, staff, outsider] = await Promise.all(
      ['Clinic Owner', 'Clinic Admin', 'Open Book', 'Front Desk', 'Outsider'].map(account),
    ) as [Account, Account, Account, Account, Account];
    practiceId = randomUUID();
    await db.adminPool.query('INSERT INTO public.practices (id, name) VALUES ($1, $2)', [practiceId, 'Two-Factor Clinic']);
    const members: Array<[Account, string, number]> = [[owner, 'owner', 40], [admin, 'admin', 35], [provider, 'provider', 30], [staff, 'staff', 20]];
    for (const [who, role, days] of members) {
      await db.adminPool.query(
        `INSERT INTO public.practice_members (practice_id, user_id, role, joined_at) VALUES ($1, $2, $3, now() - make_interval(days => $4))`,
        [practiceId, who.id, role, days],
      );
    }
    await db.adminPool.query(
      `INSERT INTO public.practice_staff_subscriptions (practice_id, seats, status, current_period_start) VALUES ($1, 1, 'active', now() - interval '3 days')`,
      [practiceId],
    );
    await db.adminPool.query('INSERT INTO public.practice_front_desk_access (practice_id, physician_id) VALUES ($1, $2)', [practiceId, provider.id]);
    patientId = randomUUID();
    await db.adminPool.query(
      `INSERT INTO public.patients (id, physician_id, first_name, last_name, date_of_birth) VALUES ($1, $2, 'Marisol', 'Ortega', '1979-05-14')`,
      [patientId, provider.id],
    );
  });

  // Every test starts with the rule off and two-factor off for the staff member.
  beforeEach(async () => {
    await db.adminPool.query('DELETE FROM public.practice_front_desk_policy WHERE practice_id = $1', [practiceId]);
    await db.adminPool.query('UPDATE public.profiles SET two_factor_enabled = false WHERE user_id = $1', [staff.id]);
  });

  after(async () => {
    api?.closeAllConnections();
    if (api) await new Promise<void>((resolve) => api.close(() => resolve()));
    await db?.pool?.end();
    await db?.adminPool?.end();
  });

  async function account(name: string): Promise<Account> {
    const id = randomUUID();
    const email = `two-factor-${id}@test.local`;
    await db.withoutActor(async (tx) => {
      await tx.query(`INSERT INTO public.users (id, email, email_confirmed_at, user_metadata) VALUES ($1, $2, now(), $3::jsonb)`, [id, email, JSON.stringify({ full_name: name })]);
      await tx.query('INSERT INTO public.profiles (user_id, full_name) VALUES ($1, $2)', [id, name]);
    });
    return { id, email, name, token: await issue({ userId: id, email }) };
  }

  const call = (who: Account, path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}`, ...(init.headers ?? {}) } });
  const refusal = async (response: Response) => [response.status, ((await response.json()) as Json).code];
  const overview = async () => (await (await call(staff, `/front-desk?practiceId=${practiceId}`)).json()) as Overview;
  const schedule = () => call(staff, `/front-desk/schedule?practiceId=${practiceId}&date=${day}`);
  const search = () => call(staff, `/front-desk/patients?practiceId=${practiceId}&clinicianId=${provider.id}&q=ortega`);
  const book = () => call(staff, '/front-desk/visits', {
    method: 'POST',
    body: JSON.stringify({ practiceId, clinicianId: provider.id, patientId, scheduledAt: `${day}T15:00:00.000Z`, durationMinutes: 15, appointmentType: 'follow-up' }),
  });
  const setRule = (who: Account, requireTwoFactor: unknown, extra: Json = {}) =>
    call(who, '/front-desk/staff/policy', { method: 'PUT', body: JSON.stringify({ practiceId, requireTwoFactor, ...extra }) });

  it('is each staff member’s own choice until the clinic requires it', async () => {
    const seen = await overview();
    assert.equal(seen.practice.covered, true);
    assert.equal(seen.practice.twoFactorNeeded, false);
    assert.equal(seen.clinicians.length, 1);
    assert.equal((await schedule()).status, 200);
    const roster = (await (await call(owner, `/front-desk/staff?practiceId=${practiceId}`)).json()) as Roster;
    assert.equal(roster.requireTwoFactor, false);
    assert.deepEqual(roster.staff.map((m) => [m.userId, m.twoFactor]), [[staff.id, false]]);
  });

  it('keeps a staff member without two-factor off the desk once required, until they turn it on', async () => {
    const turnedOn = await setRule(admin, true);
    assert.equal(turnedOn.status, 200);
    const roster = (await turnedOn.json()) as Roster;
    assert.equal(roster.requireTwoFactor, true);
    assert.deepEqual(roster.staff.map((m) => [m.userId, m.twoFactor]), [[staff.id, false]]);

    // The seat stays theirs; nothing of anybody's schedule is named to them.
    const refused = await overview();
    assert.equal(refused.practice.covered, true);
    assert.equal(refused.practice.twoFactorNeeded, true);
    assert.deepEqual(refused.clinicians, []);
    assert.deepEqual(await refusal(await schedule()), [403, 'two_factor_required']);
    assert.deepEqual(await refusal(await search()), [403, 'two_factor_required']);
    assert.deepEqual(await refusal(await book()), [403, 'two_factor_required']);
    const booked = await db.adminPool.query('SELECT 1 FROM public.appointments WHERE physician_id = $1', [provider.id]);
    assert.equal(booked.rowCount, 0);

    await db.adminPool.query('UPDATE public.profiles SET two_factor_enabled = true WHERE user_id = $1', [staff.id]);
    const opened = await overview();
    assert.equal(opened.practice.twoFactorNeeded, false);
    assert.equal(opened.clinicians.length, 1);
    assert.equal((await schedule()).status, 200);
    assert.equal((await search()).status, 200);
    const later = (await (await call(owner, `/front-desk/staff?practiceId=${practiceId}`)).json()) as Roster;
    assert.deepEqual(later.staff.map((m) => [m.userId, m.twoFactor]), [[staff.id, true]]);
  });

  it('is recorded once per change, and turned off again it is each staff member’s choice', async () => {
    assert.equal((await setRule(owner, true)).status, 200);
    assert.equal((await setRule(owner, true)).status, 200);
    assert.deepEqual(await refusal(await schedule()), [403, 'two_factor_required']);
    const turnedOff = await setRule(owner, false);
    assert.equal(((await turnedOff.json()) as Roster).requireTwoFactor, false);
    assert.equal((await schedule()).status, 200);

    const audited = await db.adminPool.query<{ actor_id: string; new_values: Json }>(
      `SELECT actor_id, new_values FROM public.audit_logs
        WHERE table_name = 'practice_front_desk_policy' AND new_values->>'practice_id' = $1 AND actor_id = $2
        ORDER BY created_at`,
      [practiceId, owner.id],
    );
    assert.deepEqual(audited.rows.map((r) => [r.actor_id, r.new_values.require_two_factor]), [[owner.id, true], [owner.id, false]]);
  });

  it('is decided only by the clinic’s owner and admins', async () => {
    for (const who of [provider, staff, outsider]) {
      assert.deepEqual(await refusal(await setRule(who, true)), [404, 'practice_not_managed'], who.name);
    }
    assert.deepEqual(await refusal(await setRule(owner, 'yes')), [400, 'invalid_request']);
    assert.deepEqual(await refusal(await setRule(owner, true, { practiceId: 'nope' })), [400, 'invalid_request']);
    assert.deepEqual(await refusal(await setRule(owner, true, { seats: 5 })), [400, 'invalid_request']);
    const rule = await db.adminPool.query('SELECT 1 FROM public.practice_front_desk_policy WHERE practice_id = $1', [practiceId]);
    assert.equal(rule.rowCount, 0);
    assert.equal((await schedule()).status, 200);
  });

  // Last: it adds a second staff member, whom the lists above do not expect.
  it('gives a call back only to a colleague who can open the desk, and never blames the caller for theirs', async () => {
    const colleague = await account('Second Desk');
    await db.adminPool.query(
      `INSERT INTO public.practice_members (practice_id, user_id, role, joined_at) VALUES ($1, $2, 'staff', now() - interval '10 days')`,
      [practiceId, colleague.id],
    );
    await db.adminPool.query('UPDATE public.practice_staff_subscriptions SET seats = 2 WHERE practice_id = $1', [practiceId]);
    await db.adminPool.query('UPDATE public.profiles SET two_factor_enabled = true WHERE user_id = $1', [staff.id]);
    assert.equal((await setRule(owner, true)).status, 200);

    const noteId = randomUUID(), requestId = randomUUID();
    await db.adminPool.query(
      `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, notes, status, signed_at, signed_by)
       VALUES ($1, $2, $3, 'Marisol Ortega', 'Synthetic', 'approved', now(), $2)`,
      [noteId, provider.id, patientId],
    );
    const post = (who: Account, path: string, body: Json) => call(who, path, { method: 'POST', body: JSON.stringify(body) });
    assert.equal((await post(provider, '/clinical/connected/visit-booking/send', {
      patientId, noteId, id: requestId, practiceId, fromDay: day, throughDay: day, confirmed: true,
    })).status, 200);
    const request = { practiceId, clinicianId: provider.id, requestId };
    const members = async () => ((await (await post(staff, '/front-desk/followups/history', request)).json()) as { members: Array<{ id: string }> }).members.map((m) => m.id);
    const giveTo = (ownerId: string) => post(staff, '/front-desk/followups/callback', {
      ...request, bookingRevision: 0, sequence: 0, mutationId: randomUUID(), calledAt: new Date().toISOString(),
      outcome: 'voicemail', ownerId, nextDay: day, confirmed: true,
    });

    assert.deepEqual(await members(), [staff.id]);
    assert.deepEqual(await refusal(await giveTo(colleague.id)), [400, 'callback_invalid']);

    await db.adminPool.query('UPDATE public.profiles SET two_factor_enabled = true WHERE user_id = $1', [colleague.id]);
    assert.deepEqual(await members(), [staff.id, colleague.id]);
    assert.equal((await giveTo(colleague.id)).status, 200);
  });
});
