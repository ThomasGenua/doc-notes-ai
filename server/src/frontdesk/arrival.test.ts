import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

/**
 * An office staff member's way in, as the running server has it: where an
 * account starts, the office staff invitations it is shown, and answering one
 * at the front desk. Requires a database, gated like the other route tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

type Json = Record<string, unknown>;
interface Account { id: string; email: string; token: string }
interface Arrival { arrival: string; invitations: Array<{ id: string; practiceName: string; senderEmail: string; expiresAt: string }> }

describe('arriving at the front desk', { skip: !HAS_DB }, () => {
  let api: Server;
  let base = '';
  let db: typeof import('../db.js');
  let issue: (typeof import('../auth/tokens.js'))['issueAccessToken'];
  let owner: Account, otherOwner: Account, formerAdmin: Account;
  let practiceId = '', otherPracticeId = '';

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    issue = (await import('../auth/tokens.js')).issueAccessToken;
    api = createServer(buildApp());
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
    [owner, otherOwner, formerAdmin] = await Promise.all([account('Clinic Owner'), account('Other Owner'), account('Former Admin')]);
    practiceId = await practice([[owner, 'owner'], [formerAdmin, 'admin']]);
    otherPracticeId = await practice([[otherOwner, 'owner']]);
    // Invited staff while an admin, then removed: those invitations add nobody.
    await db.adminPool.query('UPDATE public.practice_members SET is_active = false WHERE practice_id = $1 AND user_id = $2', [practiceId, formerAdmin.id]);
  });

  after(async () => {
    api?.closeAllConnections();
    if (api) await new Promise<void>((resolve) => api.close(() => resolve()));
    await db?.pool?.end();
    await db?.adminPool?.end();
  });

  async function account(name: string, verified = true): Promise<Account> {
    const id = randomUUID();
    const email = `arrival-${id}@test.local`;
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at, user_metadata) VALUES ($1, $2, ${verified ? 'now()' : 'NULL'}, $3::jsonb)`,
        [id, email, JSON.stringify({ full_name: name })],
      );
      await tx.query('INSERT INTO public.profiles (user_id, full_name) VALUES ($1, $2)', [id, name]);
    });
    return { id, email, token: await issue({ userId: id, email }) };
  }

  async function practice(members: Array<[Account, string]>): Promise<string> {
    const id = randomUUID();
    await db.adminPool.query('INSERT INTO public.practices (id, name) VALUES ($1, $2)', [id, `Clinic ${id.slice(0, 8)}`]);
    for (const [who, role] of members) {
      await db.adminPool.query('INSERT INTO public.practice_members (practice_id, user_id, role) VALUES ($1, $2, $3)', [id, who.id, role]);
    }
    return id;
  }

  async function invite(to: Account, role: string, options: { practice?: string; from?: Account; expired?: boolean } = {}): Promise<string> {
    const id = randomUUID();
    await db.adminPool.query(
      `INSERT INTO public.practice_invitations (id, practice_id, invited_by, recipient_email, role, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() - interval '8 days' * $6::int, now() + interval '7 days' - interval '8 days' * $6::int)`,
      [id, options.practice ?? practiceId, (options.from ?? owner).id, to.email.toLowerCase(), role, options.expired ? 1 : 0],
    );
    return id;
  }

  const call = (who: Account, path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}`, ...(init.headers ?? {}) },
    });
  const arrival = async (who: Account) => {
    const response = await call(who, '/front-desk/account');
    assert.equal(response.status, 200);
    return (await response.json()) as Arrival;
  };
  const answer = (who: Account, id: string, choice: string) => call(who, `/front-desk/invitations/${id}/${choice}`, { method: 'POST', body: '{}' });
  const refusal = async (response: Response) => [response.status, ((await response.json()) as Json).code];

  it('starts a new account in the workspace, where the clinician setup is', async () => {
    const fresh = await account('New Clinician');
    assert.deepEqual(await arrival(fresh), { arrival: 'workspace', invitations: [] });
    assert.equal((await call(fresh, '/front-desk/account', { headers: { Authorization: '' } })).status, 401);
  });

  it('starts somebody invited as office staff at the front desk, with the invitation', async () => {
    const receptionist = await account('Receptionist');
    const id = await invite(receptionist, 'staff');
    const seen = await arrival(receptionist);
    assert.equal(seen.arrival, 'front-desk');
    assert.equal(seen.invitations.length, 1);
    assert.equal(seen.invitations[0]!.id, id);
    assert.equal(seen.invitations[0]!.senderEmail, owner.email);
    assert.match(seen.invitations[0]!.practiceName, /^Clinic /);
    assert.ok(Date.parse(seen.invitations[0]!.expiresAt) > Date.now());
  });

  it('shows only invitations that could still be accepted', async () => {
    const receptionist = await account('Careful Receptionist');
    await invite(receptionist, 'staff', { expired: true });
    await invite(receptionist, 'staff', { from: formerAdmin });
    const revoked = await invite(receptionist, 'staff', { practice: otherPracticeId, from: otherOwner });
    await db.adminPool.query(`UPDATE public.practice_invitations SET state = 'revoked' WHERE id = $1`, [revoked]);
    assert.deepEqual(await arrival(receptionist), { arrival: 'workspace', invitations: [] });

    // Accepting never replaces a membership: a second invitation to the same clinic is not offered.
    const member = await account('Already Staff');
    await db.adminPool.query(`INSERT INTO public.practice_members (practice_id, user_id, role) VALUES ($1, $2, 'staff')`, [practiceId, member.id]);
    await invite(member, 'staff');
    assert.deepEqual(await arrival(member), { arrival: 'front-desk', invitations: [] });

    const unverified = await account('Unverified', false);
    await invite(unverified, 'staff');
    assert.deepEqual(await arrival(unverified), { arrival: 'workspace', invitations: [] });
  });

  it('leaves somebody also invited as a clinician in the workspace, where the dashboard answers both', async () => {
    const both = await account('Two Invitations');
    await invite(both, 'staff');
    await invite(both, 'provider', { practice: otherPracticeId, from: otherOwner });
    const seen = await arrival(both);
    assert.equal(seen.arrival, 'workspace');
    // The clinician's invitation is the dashboard's: only the staff one is listed here.
    assert.equal(seen.invitations.length, 1);
  });

  it('accepts an office staff invitation, once, and the account is office staff from then on', async () => {
    const receptionist = await account('Joining Receptionist');
    const id = await invite(receptionist, 'staff');
    const accepted = await answer(receptionist, id, 'accept');
    assert.equal(accepted.status, 200);
    assert.deepEqual(await accepted.json(), { id, state: 'accepted' });
    const { rows } = await db.adminPool.query('SELECT role, is_active FROM public.practice_members WHERE practice_id = $1 AND user_id = $2', [practiceId, receptionist.id]);
    assert.deepEqual(rows, [{ role: 'staff', is_active: true }]);
    assert.deepEqual(await arrival(receptionist), { arrival: 'front-desk', invitations: [] });

    // A retry after a dropped connection is answered the same, and adds nothing.
    assert.equal((await answer(receptionist, id, 'accept')).status, 200);
    assert.equal((await db.adminPool.query('SELECT 1 FROM public.practice_members WHERE user_id = $1', [receptionist.id])).rowCount, 1);
    assert.deepEqual(await refusal(await answer(receptionist, id, 'decline')), [409, 'invitation_closed']);

    const audited = await db.adminPool.query(
      `SELECT new_values->>'operation' AS operation FROM public.audit_logs WHERE table_name = 'practice_invitations' AND record_id = $1`,
      [id],
    );
    assert.deepEqual(audited.rows.map((row) => row.operation), ['accept']);
  });

  it('declines an office staff invitation without joining', async () => {
    const receptionist = await account('Declining Receptionist');
    const id = await invite(receptionist, 'staff');
    const declined = await answer(receptionist, id, 'decline');
    assert.deepEqual(await declined.json(), { id, state: 'declined' });
    assert.equal((await db.adminPool.query('SELECT 1 FROM public.practice_members WHERE user_id = $1', [receptionist.id])).rowCount, 0);
    assert.deepEqual(await refusal(await answer(receptionist, id, 'accept')), [409, 'invitation_closed']);
  });

  it('answers only office staff invitations made out to this account, and says why not', async () => {
    const receptionist = await account('Receptionist A');
    const somebodyElse = await account('Receptionist B');
    const theirs = await invite(somebodyElse, 'staff');
    assert.deepEqual(await refusal(await answer(receptionist, theirs, 'accept')), [404, 'invitation_not_found']);
    assert.deepEqual(await refusal(await answer(receptionist, randomUUID(), 'accept')), [404, 'invitation_not_found']);

    const clinicianInvitation = await invite(receptionist, 'provider');
    assert.deepEqual(await refusal(await answer(receptionist, clinicianInvitation, 'accept')), [409, 'not_staff_invitation']);

    const expired = await invite(receptionist, 'staff', { expired: true });
    assert.deepEqual(await refusal(await answer(receptionist, expired, 'accept')), [409, 'invitation_closed']);
    const fromFormerAdmin = await invite(receptionist, 'staff', { from: formerAdmin });
    assert.deepEqual(await refusal(await answer(receptionist, fromFormerAdmin, 'accept')), [409, 'invitation_closed']);

    const unverified = await account('Unverified Receptionist', false);
    const waiting = await invite(unverified, 'staff');
    assert.deepEqual(await refusal(await answer(unverified, waiting, 'accept')), [404, 'invitation_not_found']);

    assert.deepEqual(await refusal(await answer(receptionist, theirs, 'join')), [400, 'invalid_request']);
    assert.deepEqual(await refusal(await answer(receptionist, 'not-an-id', 'accept')), [400, 'invalid_request']);
    assert.equal((await db.adminPool.query('SELECT 1 FROM public.practice_members WHERE user_id = ANY($1::uuid[])', [[receptionist.id, somebodyElse.id, unverified.id]])).rowCount, 0);
  });

  it('keeps a clinician in the workspace even when they are office staff somewhere', async () => {
    const setUp = await account('Set Up Clinician');
    await db.adminPool.query(
      `INSERT INTO public.onboarding_progress (user_id, completed) VALUES ($1, '{"scribe_v1": {"version": 1, "status": "completed"}}'::jsonb)`,
      [setUp.id],
    );
    const withCharts = await account('Clinician With Charts');
    await db.adminPool.query(`INSERT INTO public.patients (physician_id, first_name, last_name) VALUES ($1, 'Own', 'Patient')`, [withCharts.id]);
    const providerToo = await account('Provider Elsewhere');
    await practice([[providerToo, 'provider']]);
    for (const who of [setUp, withCharts, providerToo]) {
      await db.adminPool.query(`INSERT INTO public.practice_members (practice_id, user_id, role) VALUES ($1, $2, 'staff')`, [otherPracticeId, who.id]);
      assert.equal((await arrival(who)).arrival, 'workspace', who.email);
    }

    // Removed by the owner: the front desk says they are no longer staff, not the clinician setup.
    const former = await account('Former Receptionist');
    await db.adminPool.query(`INSERT INTO public.practice_members (practice_id, user_id, role, is_active) VALUES ($1, $2, 'staff', false)`, [otherPracticeId, former.id]);
    assert.equal((await arrival(former)).arrival, 'front-desk');

    // A setup that was skipped is not a clinician's workspace.
    const skipped = await account('Skipped Setup');
    await db.adminPool.query(
      `INSERT INTO public.onboarding_progress (user_id, completed) VALUES ($1, '{"scribe_v1": {"version": 1, "status": "skipped"}}'::jsonb)`,
      [skipped.id],
    );
    await db.adminPool.query(`INSERT INTO public.practice_members (practice_id, user_id, role) VALUES ($1, $2, 'staff')`, [otherPracticeId, skipped.id]);
    assert.equal((await arrival(skipped)).arrival, 'front-desk');
  });
});
