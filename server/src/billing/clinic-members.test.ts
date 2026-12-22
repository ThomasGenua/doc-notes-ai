import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

/**
 * A clinic's clinicians as its owner and admins manage them: who holds a seat,
 * taking out one who has left, and handing the clinic to another of them.
 * Requires a database, gated like the other route tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);
const PASSWORD = 'Clinic-Members-Test-42';

type Json = Record<string, unknown>;
interface Account { id: string; email: string; token: string }
interface Entry { userId: string; name: string; email: string; role: string; active: boolean; covered: boolean | null; changeable: boolean }

describe('a clinic’s clinicians', { skip: !HAS_DB }, () => {
  let api: Server;
  let base = '';
  let db: typeof import('../db.js');
  let issue: (typeof import('../auth/tokens.js'))['issueAccessToken'];
  let encrypted = '';
  let owner: Account, admin: Account, provider: Account, late: Account, desk: Account, outsider: Account;
  let practiceId = '';

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.ACCOUNT_DELETE_ATTEMPTS_PER_HOUR = '10000';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    issue = (await import('../auth/tokens.js')).issueAccessToken;
    encrypted = await (await import('../auth/password.js')).hashPassword(PASSWORD);
    api = createServer(buildApp());
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
    [owner, admin, provider, late, desk, outsider] = await Promise.all(
      ['Olive Owner', 'Ada Admin', 'Pat Provider', 'Lee Late', 'Dana Desk', 'Oz Outsider'].map(account),
    ) as [Account, Account, Account, Account, Account, Account];
    practiceId = randomUUID();
    await db.adminPool.query('INSERT INTO public.practices (id, name) VALUES ($1, $2)', [practiceId, 'Members Clinic']);
    await db.adminPool.query(`INSERT INTO public.practice_subscriptions (practice_id, seats, status) VALUES ($1, 3, 'active')`, [practiceId]);
  });

  // Every test starts from the same clinic: three seats, four clinicians in the
  // order they joined, and one member of the office staff.
  beforeEach(async () => {
    await db.withoutActor(async (tx) => {
      await tx.query('DELETE FROM public.practice_members WHERE practice_id = $1', [practiceId]);
      await tx.query('UPDATE public.practices SET created_by = $2 WHERE id = $1', [practiceId, owner.id]);
      const members: Array<[Account, string]> = [[owner, 'owner'], [admin, 'admin'], [provider, 'provider'], [late, 'provider'], [desk, 'staff']];
      for (const [i, [who, role]] of members.entries()) {
        await tx.query(
          `INSERT INTO public.practice_members (practice_id, user_id, role, joined_at) VALUES ($1, $2, $3, now() - make_interval(days => $4))`,
          [practiceId, who.id, role, 40 - i],
        );
      }
    });
  });

  after(async () => {
    if (api) await new Promise<void>((resolve) => api.close(() => resolve()));
    await db?.pool.end();
    if (db && db.adminPool !== db.pool) await db.adminPool.end();
  });

  async function account(name: string): Promise<Account> {
    const id = randomUUID();
    const email = `clinic-members-${id}@test.local`;
    await db.withoutActor(async (tx) => {
      await tx.query('INSERT INTO public.users (id, email, encrypted_password, email_confirmed_at) VALUES ($1, $2, $3, now())', [id, email, encrypted]);
      await tx.query('INSERT INTO public.profiles (user_id, full_name) VALUES ($1, $2)', [id, name]);
    });
    return { id, email, token: await issue({ userId: id, email }) };
  }
  const call = (who: Account, path = '', init: RequestInit = {}) =>
    fetch(`${base}/billing/clinic/clinicians${path}`, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}` } });
  const list = async (who: Account) => ((await (await call(who, `?practiceId=${practiceId}`)).json()) as { clinicians: Entry[] }).clinicians;
  const setActive = (who: Account, member: Account, active: boolean) =>
    call(who, `/${member.id}`, { method: 'PATCH', body: JSON.stringify({ practiceId, active }) });
  const makeOwner = (who: Account, member: Account, proof: Json = { password: PASSWORD }) =>
    call(who, `/${member.id}/owner`, { method: 'POST', body: JSON.stringify({ practiceId, ...proof }) });
  const refusal = async (response: Response) => [response.status, ((await response.json()) as Json).code];
  const roles = async () => Object.fromEntries((await db.adminPool.query<{ user_id: string; role: string }>(
    'SELECT user_id, role FROM public.practice_members WHERE practice_id = $1 AND is_active', [practiceId])).rows.map((row) => [row.user_id, row.role]));

  it('lists them in the order the seats cover them, for the owner and admins only', async () => {
    const seen = await list(owner);
    assert.deepEqual(seen.map((c) => [c.name, c.role, c.covered, c.changeable]), [
      ['Olive Owner', 'owner', true, false],
      ['Ada Admin', 'admin', true, true],
      ['Pat Provider', 'provider', true, true],
      ['Lee Late', 'provider', false, true],
    ]);
    // An admin manages the providers: not the owner, another admin, or themself.
    assert.deepEqual((await list(admin)).map((c) => c.changeable), [false, false, true, true]);
    for (const who of [provider, desk, outsider]) assert.deepEqual(await refusal(await call(who, `?practiceId=${practiceId}`)), [404, 'practice_not_managed']);
    assert.equal((await fetch(`${base}/billing/clinic/clinicians?practiceId=${practiceId}`)).status, 401);
    assert.equal((await call(owner, '?practiceId=nonsense')).status, 400);
  });

  it('passes a departed clinician’s seat on, closes their schedule to the front desk, and restores them at the back of the line', async () => {
    await db.adminPool.query('INSERT INTO public.practice_front_desk_access (practice_id, physician_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [practiceId, provider.id]);
    const left = await setActive(owner, provider, false);
    assert.equal(left.status, 200);
    const now = ((await left.json()) as { clinicians: Entry[] }).clinicians;
    assert.deepEqual(now.map((c) => [c.name, c.active, c.covered]), [
      ['Olive Owner', true, true], ['Ada Admin', true, true], ['Lee Late', true, true], ['Pat Provider', false, null],
    ]);
    assert.equal((await db.adminPool.query('SELECT 1 FROM public.practice_front_desk_access WHERE practice_id = $1 AND physician_id = $2', [practiceId, provider.id])).rows.length, 0);
    const logged = (await db.adminPool.query<{ new_values: Json }>(
      `SELECT new_values FROM public.audit_logs WHERE physician_id = $1 AND table_name = 'practice_members' ORDER BY seq DESC LIMIT 1`, [owner.id])).rows[0]!;
    assert.deepEqual(logged.new_values, { practice_id: practiceId, user_id: provider.id, role: 'provider', active: false });

    assert.equal((await setActive(admin, provider, true)).status, 200);
    assert.deepEqual((await list(owner)).map((c) => [c.name, c.covered]), [['Olive Owner', true], ['Ada Admin', true], ['Lee Late', true], ['Pat Provider', false]]);
    // Whether the front desk runs their schedule is theirs to decide again.
    assert.equal((await db.adminPool.query('SELECT 1 FROM public.practice_front_desk_access WHERE practice_id = $1 AND physician_id = $2', [practiceId, provider.id])).rows.length, 0);
  });

  it('lets nobody remove the owner, an admin another admin, or either of them office staff or a stranger', async () => {
    assert.deepEqual(await refusal(await setActive(admin, owner, false)), [403, 'member_not_changeable']);
    assert.deepEqual(await refusal(await setActive(owner, owner, false)), [403, 'member_not_changeable']);
    assert.deepEqual(await refusal(await setActive(admin, admin, false)), [403, 'member_not_changeable']);
    assert.deepEqual(await refusal(await setActive(owner, desk, false)), [404, 'clinician_not_found']);
    assert.deepEqual(await refusal(await setActive(owner, outsider, true)), [404, 'clinician_not_found']);
    assert.deepEqual(await refusal(await setActive(provider, late, false)), [404, 'practice_not_managed']);
    assert.equal(Object.keys(await roles()).length, 5);
    assert.equal((await setActive(owner, admin, false)).status, 200);
  });

  it('hands the clinic over once the owner proves who they are, and keeps exactly one owner', async () => {
    assert.deepEqual(await refusal(await makeOwner(owner, provider, {})), [400, 'password_required']);
    assert.deepEqual(await refusal(await makeOwner(owner, provider, { password: 'not-it' })), [401, 'bad_password']);
    assert.equal((await roles())[owner.id], 'owner');

    assert.equal((await makeOwner(owner, provider)).status, 200);
    const after = await roles();
    assert.deepEqual([after[provider.id], after[owner.id], after[admin.id]], ['owner', 'admin', 'admin']);
    // Whoever made the clinic could read it whether or not they were in it. That goes too.
    assert.equal((await db.adminPool.query<{ created_by: string }>('SELECT created_by FROM public.practices WHERE id = $1', [practiceId])).rows[0]!.created_by, provider.id);
    for (const whose of [owner, provider]) {
      const { rows } = await db.adminPool.query<{ actor_id: string; new_values: Json }>(
        `SELECT actor_id, new_values FROM public.audit_logs WHERE physician_id = $1 AND table_name = 'practice_members' ORDER BY seq DESC LIMIT 1`, [whose.id]);
      assert.deepEqual([rows[0]!.actor_id, rows[0]!.new_values], [owner.id, { practice_id: practiceId, owner: provider.id, previous_owner: owner.id }]);
    }
    // It is the new owner's now, to give back or not.
    assert.deepEqual(await refusal(await makeOwner(owner, admin)), [403, 'not_practice_owner']);
    assert.deepEqual(await refusal(await setActive(owner, provider, false)), [403, 'member_not_changeable']);
    assert.equal((await setActive(provider, owner, false)).status, 200);
  });

  it('is handed only to a clinician who is in it', async () => {
    assert.deepEqual(await refusal(await makeOwner(admin, admin)), [403, 'not_practice_owner']);
    for (const to of [desk, outsider, owner]) assert.deepEqual(await refusal(await makeOwner(owner, to)), [404, 'clinician_not_found']);
    await setActive(owner, late, false);
    assert.deepEqual(await refusal(await makeOwner(owner, late)), [404, 'clinician_not_found']);
    assert.equal((await roles())[owner.id], 'owner');
  });
});
