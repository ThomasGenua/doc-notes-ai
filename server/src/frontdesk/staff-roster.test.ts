import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

/**
 * A practice's office staff as its owner and admins manage them: who they
 * are, which of them the seats cover, taking one off the front desk and
 * restoring them. Requires a database, gated like the other route tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

type Json = Record<string, unknown>;
interface Account { id: string; email: string; token: string; name: string }
interface Entry { userId: string; name: string; email: string; active: boolean; joinedAt: string; seat: { state: string; covered: boolean } | null }

describe('a practice’s office staff', { skip: !HAS_DB }, () => {
  let api: Server;
  let base = '';
  let db: typeof import('../db.js');
  let issue: (typeof import('../auth/tokens.js'))['issueAccessToken'];
  let owner: Account, admin: Account, provider: Account, first: Account, second: Account, outsider: Account, otherStaff: Account;
  let practiceId = '', otherPracticeId = '';

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    issue = (await import('../auth/tokens.js')).issueAccessToken;
    api = createServer(buildApp());
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
    [owner, admin, provider, first, second, outsider, otherStaff] = await Promise.all(
      ['Clinic Owner', 'Clinic Admin', 'Clinic Provider', 'First Desk', 'Second Desk', 'Outsider', 'Other Desk'].map(account),
    ) as [Account, Account, Account, Account, Account, Account, Account];
    practiceId = randomUUID();
    otherPracticeId = randomUUID();
    await db.adminPool.query('INSERT INTO public.practices (id, name) VALUES ($1, $2), ($3, $4)', [practiceId, 'Roster Clinic', otherPracticeId, 'Other Clinic']);
    await db.adminPool.query(`INSERT INTO public.practice_members (practice_id, user_id, role) VALUES ($1, $2, 'staff')`, [otherPracticeId, otherStaff.id]);
    await db.adminPool.query(
      `INSERT INTO public.practice_staff_subscriptions (practice_id, seats, status, current_period_start) VALUES ($1, 1, 'active', now() - interval '3 days')`,
      [practiceId],
    );
  });

  // Every test starts from the same clinic: two staff in the order they
  // joined, one seat, so the first is covered and the second is not.
  beforeEach(async () => {
    await db.adminPool.query('DELETE FROM public.practice_members WHERE practice_id = $1', [practiceId]);
    const members: Array<[Account, string, number]> = [[owner, 'owner', 40], [admin, 'admin', 35], [provider, 'provider', 30], [first, 'staff', 20], [second, 'staff', 10]];
    for (const [who, role, days] of members) {
      await db.adminPool.query(
        `INSERT INTO public.practice_members (practice_id, user_id, role, joined_at) VALUES ($1, $2, $3, now() - make_interval(days => $4))`,
        [practiceId, who.id, role, days],
      );
    }
    await db.adminPool.query('INSERT INTO public.practice_front_desk_access (practice_id, physician_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [practiceId, provider.id]);
  });

  after(async () => {
    api?.closeAllConnections();
    if (api) await new Promise<void>((resolve) => api.close(() => resolve()));
    await db?.pool?.end();
    await db?.adminPool?.end();
  });

  async function account(name: string): Promise<Account> {
    const id = randomUUID();
    const email = `roster-${id}@test.local`;
    await db.withoutActor(async (tx) => {
      await tx.query(`INSERT INTO public.users (id, email, email_confirmed_at, user_metadata) VALUES ($1, $2, now(), $3::jsonb)`, [id, email, JSON.stringify({ full_name: name })]);
      await tx.query('INSERT INTO public.profiles (user_id, full_name) VALUES ($1, $2)', [id, name]);
    });
    return { id, email, name, token: await issue({ userId: id, email }) };
  }

  const call = (who: Account, path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}`, ...(init.headers ?? {}) } });
  const roster = async (who: Account, practice = practiceId) => {
    const response = await call(who, `/front-desk/staff?practiceId=${practice}`);
    assert.equal(response.status, 200);
    return ((await response.json()) as { staff: Entry[] }).staff;
  };
  const setActive = (who: Account, member: Account, active: boolean, practice = practiceId) =>
    call(who, `/front-desk/staff/${member.id}`, { method: 'PATCH', body: JSON.stringify({ practiceId: practice, active }) });
  const refusal = async (response: Response) => [response.status, ((await response.json()) as Json).code];
  const summary = (entries: Entry[]) => entries.map((e) => [e.name, e.active, e.seat ? e.seat.covered : null]);

  it('shows the owner and admins who the office staff are, and whom the seats cover, in the order they joined', async () => {
    for (const manager of [owner, admin]) {
      const staff = await roster(manager);
      assert.deepEqual(summary(staff), [['First Desk', true, true], ['Second Desk', true, false]]);
      assert.equal(staff[0]!.email, first.email);
      assert.equal(staff[1]!.seat!.state, 'over_seats');
    }
  });

  it('is not shown to clinicians, staff or anybody outside the clinic', async () => {
    for (const who of [provider, first, outsider, otherStaff]) {
      assert.deepEqual(await refusal(await call(who, `/front-desk/staff?practiceId=${practiceId}`)), [404, 'practice_not_managed'], who.name);
    }
    assert.deepEqual(await refusal(await call(owner, '/front-desk/staff?practiceId=nope')), [400, 'invalid_request']);
    assert.equal((await call(owner, `/front-desk/staff?practiceId=${practiceId}`, { headers: { Authorization: '' } })).status, 401);
  });

  it('takes a staff member off the front desk at once, and their seat goes to the next in line', async () => {
    assert.equal((await call(first, '/front-desk/schedule?practiceId=' + practiceId + '&date=2030-01-02')).status, 200);
    const removed = await setActive(owner, first, false);
    assert.equal(removed.status, 200);
    assert.deepEqual(summary(((await removed.json()) as { staff: Entry[] }).staff), [['Second Desk', true, true], ['First Desk', false, null]]);

    // The next request is refused: nothing waits for a token to expire.
    assert.deepEqual(await refusal(await call(first, '/front-desk')), [403, 'not_practice_staff']);
    assert.equal((await call(second, '/front-desk/schedule?practiceId=' + practiceId + '&date=2030-01-02')).status, 200);

    const audited = await db.adminPool.query(
      `SELECT physician_id, actor_id, new_values FROM public.audit_logs WHERE table_name = 'practice_members' AND new_values->>'user_id' = $1`,
      [first.id],
    );
    assert.equal(audited.rowCount, 1);
    assert.equal(audited.rows[0].actor_id, owner.id);
    assert.deepEqual(audited.rows[0].new_values, { practice_id: practiceId, user_id: first.id, role: 'staff', active: false });

    // Asked again, nothing more happens.
    assert.equal((await setActive(owner, first, false)).status, 200);
    assert.equal((await db.adminPool.query(`SELECT 1 FROM public.audit_logs WHERE table_name = 'practice_members' AND new_values->>'user_id' = $1`, [first.id])).rowCount, 1);
  });

  it('restores a former staff member at the back of the line, without taking the seat of whoever holds it', async () => {
    await setActive(admin, first, false);
    const restored = await setActive(admin, first, true);
    assert.equal(restored.status, 200);
    assert.deepEqual(summary(((await restored.json()) as { staff: Entry[] }).staff), [['Second Desk', true, true], ['First Desk', true, false]]);
    assert.deepEqual(await refusal(await call(first, `/front-desk/schedule?practiceId=${practiceId}&date=2030-01-02`)), [402, 'staff_seat_required']);
  });

  it('changes only office staff, and only for the clinic’s owner and admins', async () => {
    for (const member of [provider, admin, owner, outsider, otherStaff]) {
      assert.deepEqual(await refusal(await setActive(owner, member, false)), [404, 'staff_member_not_found'], member.name);
    }
    assert.deepEqual(await refusal(await setActive(admin, admin, false)), [404, 'staff_member_not_found']);
    for (const who of [provider, first, second, outsider]) {
      assert.deepEqual(await refusal(await setActive(who, second, false)), [404, 'practice_not_managed'], who.name);
    }
    assert.deepEqual(await refusal(await setActive(owner, otherStaff, false, otherPracticeId)), [404, 'practice_not_managed']);
    assert.deepEqual(await refusal(await call(owner, `/front-desk/staff/${second.id}`, { method: 'PATCH', body: JSON.stringify({ practiceId, active: 'no' }) })), [400, 'invalid_request']);
    assert.deepEqual(await refusal(await call(owner, `/front-desk/staff/${second.id}`, { method: 'PATCH', body: JSON.stringify({ practiceId, active: false, role: 'owner' }) })), [400, 'invalid_request']);

    const { rows } = await db.adminPool.query<{ user_id: string; role: string; is_active: boolean }>(
      'SELECT user_id, role, is_active FROM public.practice_members WHERE practice_id = $1 ORDER BY joined_at',
      [practiceId],
    );
    assert.deepEqual(rows.map((r) => [r.role, r.is_active]), [['owner', true], ['admin', true], ['provider', true], ['staff', true], ['staff', true]]);
  });

  it('refuses an owner or admin who has since left the clinic', async () => {
    await db.adminPool.query('UPDATE public.practice_members SET is_active = false WHERE practice_id = $1 AND user_id = $2', [practiceId, admin.id]);
    assert.deepEqual(await refusal(await call(admin, `/front-desk/staff?practiceId=${practiceId}`)), [404, 'practice_not_managed']);
    assert.deepEqual(await refusal(await setActive(admin, second, false)), [404, 'practice_not_managed']);
  });
});
