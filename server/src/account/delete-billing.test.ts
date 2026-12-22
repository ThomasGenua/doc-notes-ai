import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

/**
 * What deleting an account does to the money, and to the clinic it was in.
 *
 * The row went and the subscription stayed: the card was charged every month
 * for an account nobody could sign in to, to cancel it. These drive the real
 * route against a stand-in for Stripe's API and assert on what Stripe was told,
 * in which order, and on what is left when it cannot be told.
 *
 * Requires a database, gated like the other route tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);
const PASSWORD = 'Delete-Billing-Test-42';

type Json = Record<string, unknown>;
interface Account { id: string; email: string; token: string }
interface Held { id: string; customer: string; status: string; cancel_at_period_end: boolean; metadata: Record<string, string> }

describe('deleting an account that pays for something', { skip: !HAS_DB }, () => {
  let api: Server, standIn: Server;
  let base = '';
  let db: typeof import('../db.js');
  let issue: (typeof import('../auth/tokens.js'))['issueAccessToken'];
  let access: typeof import('../frontdesk/access.js');
  let sync: (typeof import('../billing/subscription-sync.js'))['syncSubscription'];
  let encrypted = '';

  /** What the stand-in holds, and what it was told, in order. */
  const held = new Map<string, Held>();
  const told: string[] = [];
  /** Set to have every change of this subscription fail on Stripe's side. */
  let refusing: string | null = null;

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.ACCOUNT_DELETE_ATTEMPTS_PER_HOUR = '10000';
    process.env.STRIPE_SECRET_KEY = 'sk_test_standin';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_standin';
    process.env.STRIPE_PRO_MONTHLY_PRICE_ID = 'price_monthly_standin';

    const body = async (req: IncomingMessage) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    };
    standIn = createServer((req, res) => {
      void (async () => {
        const [path = '', query = ''] = (req.url ?? '').split('?');
        const form = await body(req);
        const send = (status: number, answer: Json) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(answer));
        };
        const out = (one: Held) => ({ object: 'subscription', items: { object: 'list', data: [] }, ...one });
        if (req.method === 'GET' && path === '/v1/subscriptions') {
          const customer = new URLSearchParams(query).get('customer');
          return send(200, { object: 'list', has_more: false, url: path, data: [...held.values()].filter((s) => s.customer === customer && s.status !== 'canceled').map(out) });
        }
        const id = path.replace('/v1/subscriptions/', '');
        const one = held.get(id);
        if (!one) return send(404, { error: { type: 'invalid_request_error', code: 'resource_missing', message: 'No such subscription' } });
        if (req.method === 'GET') return send(200, out(one));
        if (refusing === id) return send(500, { error: { type: 'api_error', message: 'Something went wrong on our side' } });
        if (req.method === 'DELETE') {
          one.status = 'canceled';
          told.push(`cancel ${id}`);
        } else {
          one.cancel_at_period_end = form.get('cancel_at_period_end') === 'true';
          told.push(`${one.cancel_at_period_end ? 'end' : 'renew'} ${id}`);
        }
        return send(200, out(one));
      })();
    });
    await new Promise<void>((resolve) => standIn.listen(0, '127.0.0.1', resolve));

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    access = await import('../frontdesk/access.js');
    issue = (await import('../auth/tokens.js')).issueAccessToken;
    sync = (await import('../billing/subscription-sync.js')).syncSubscription;
    encrypted = await (await import('../auth/password.js')).hashPassword(PASSWORD);
    (await import('../billing/stripe.js')).useStripeStandIn({ host: '127.0.0.1', port: (standIn.address() as { port: number }).port, protocol: 'http' });
    api = createServer(buildApp());
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  beforeEach(() => {
    told.length = 0;
    refusing = null;
  });

  after(async () => {
    api?.closeAllConnections();
    standIn?.closeAllConnections();
    if (api) await new Promise<void>((resolve) => api.close(() => resolve()));
    if (standIn) await new Promise<void>((resolve) => standIn.close(() => resolve()));
    await db?.pool.end();
    if (db && db.adminPool !== db.pool) await db.adminPool.end();
  });

  async function account(): Promise<Account> {
    const id = randomUUID();
    const email = `delete-billing-${id}@test.local`;
    await db.withoutActor(async (tx) => {
      await tx.query('INSERT INTO public.users (id, email, encrypted_password, email_confirmed_at) VALUES ($1, $2, $3, now())', [id, email, encrypted]);
      await tx.query(`INSERT INTO public.profiles (user_id, full_name) VALUES ($1, 'Delete Billing')`, [id]);
    });
    return { id, email, token: await issue({ userId: id, email }) };
  }
  const call = (who: Account, init: RequestInit = {}) =>
    fetch(`${base}/account/delete`, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}` } });
  const remove = (who: Account) => call(who, { method: 'POST', body: JSON.stringify({ password: PASSWORD }) });
  const exists = async (who: Account) => (await db.adminPool.query('SELECT 1 FROM public.users WHERE id = $1', [who.id])).rows.length === 1;

  /** A subscription at the stand-in. */
  function hold(name: string, customer: string, over: Partial<Held> = {}): Held {
    const one: Held = { id: `sub_${name}_${randomUUID()}`, customer, status: 'active', cancel_at_period_end: false, metadata: {}, ...over };
    held.set(one.id, one);
    return one;
  }
  async function subscribed(who: Account): Promise<Held> {
    const one = hold('own', `cus_${who.id}`, { metadata: { user_id: who.id } });
    await db.adminPool.query(
      `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status, stripe_customer_id, stripe_subscription_id) VALUES ($1, 'pro_monthly', 'active', $2, $3)`,
      [who.id, one.customer, one.id],
    );
    return one;
  }
  async function clinic(members: Array<[Account, string]>): Promise<{ id: string; name: string }> {
    const id = randomUUID();
    const name = `Closing Clinic ${id.slice(0, 8)}`;
    await db.adminPool.query('INSERT INTO public.practices (id, name) VALUES ($1, $2)', [id, name]);
    for (const [i, [who, role]] of members.entries()) {
      await db.adminPool.query(
        `INSERT INTO public.practice_members (practice_id, user_id, role, joined_at) VALUES ($1, $2, $3, now() - make_interval(days => $4))`,
        [id, who.id, role, 20 - i],
      );
    }
    return { id, name };
  }
  async function clinicPlans(practiceId: string): Promise<{ plan: Held; staff: Held }> {
    const customer = `cus_clinic_${practiceId}`;
    const plan = hold('plan', customer, { metadata: { practice_id: practiceId } });
    const staff = hold('staff', customer, { metadata: { practice_id: practiceId } });
    await db.adminPool.query(`INSERT INTO public.practice_subscriptions (practice_id, seats, status, stripe_customer_id, stripe_subscription_id) VALUES ($1, 1, 'active', $2, $3)`, [practiceId, customer, plan.id]);
    await db.adminPool.query(
      `INSERT INTO public.practice_staff_subscriptions (practice_id, seats, status, stripe_customer_id, stripe_subscription_id, current_period_start) VALUES ($1, 1, 'active', $2, $3, now())`,
      [practiceId, customer, staff.id],
    );
    return { plan, staff };
  }

  it('stops the subscription before anything is deleted, and cancels it once the account is gone', async () => {
    const doctor = await account();
    const own = await subscribed(doctor);
    // Paid for twice once: both are charged, so both are stopped.
    const extra = hold('extra', own.customer, { metadata: { user_id: doctor.id } });
    assert.deepEqual(await (await call(doctor)).json(), { paying: true, clinics: [] });

    const response = await remove(doctor);
    assert.equal(response.status, 200);
    assert.equal(((await response.json()) as Json).subscriptionCancelled, true);
    assert.equal(await exists(doctor), false);
    assert.deepEqual(told.slice(0, 2).sort(), [`end ${extra.id}`, `end ${own.id}`]);
    assert.deepEqual(told.slice(2).sort(), [`cancel ${extra.id}`, `cancel ${own.id}`]);

    // What Stripe reports about it afterwards is nobody's to fix.
    const late = { id: own.id, customer: own.customer, status: 'canceled', cancel_at_period_end: true, metadata: own.metadata, items: { data: [{ price: { id: 'price_monthly_standin' } }] } };
    assert.equal(await sync(late as unknown as Parameters<typeof sync>[0]), 'ignored_stale');
  });

  it('deletes nothing when the charges cannot be stopped, and leaves every renewal as it was', async () => {
    const doctor = await account();
    const own = await subscribed(doctor);
    const extra = hold('extra', own.customer, { metadata: { user_id: doctor.id } });
    refusing = extra.id;
    const refused = await remove(doctor);
    assert.deepEqual([refused.status, ((await refused.json()) as Json).code], [502, 'billing_not_stopped']);
    assert.equal(await exists(doctor), true);
    assert.deepEqual([held.get(own.id)!.cancel_at_period_end, held.get(own.id)!.status], [false, 'active']);

    refusing = null;
    assert.equal((await remove(doctor)).status, 200);
  });

  it('needs nothing from Stripe for an account that never paid, or whose subscription is over', async () => {
    const trial = await account();
    assert.deepEqual(await (await call(trial)).json(), { paying: false, clinics: [] });
    assert.equal((await remove(trial)).status, 200);

    const lapsed = await account();
    const own = await subscribed(lapsed);
    held.get(own.id)!.status = 'canceled';
    await db.adminPool.query(`UPDATE public.gptdoc_subscriptions SET status = 'canceled' WHERE user_id = $1`, [lapsed.id]);
    assert.equal(((await (await call(lapsed)).json()) as Json).paying, false);
    const response = await remove(lapsed);
    assert.deepEqual([response.status, ((await response.json()) as Json).subscriptionCancelled], [200, false]);
    assert.deepEqual(told, []);
  });

  it('closes the clinic of an owner nobody else works with as a clinician, and ends its staff’s front desk', async () => {
    const [doctor, desk] = [await account(), await account()];
    const own = await clinic([[doctor, 'owner'], [desk, 'staff']]);
    const { plan, staff } = await clinicPlans(own.id);
    assert.equal((await access.staffMemberships(desk.id))[0]?.covered, true);
    assert.deepEqual(await (await call(doctor)).json(), { paying: true, clinics: [{ id: own.id, name: own.name, clinicians: 0, staff: 1 }] });

    assert.equal((await remove(doctor)).status, 200);
    assert.deepEqual([held.get(plan.id)!.status, held.get(staff.id)!.status], ['canceled', 'canceled']);
    // Their account is their own, and stays. The front desk they worked at is gone.
    assert.equal(await exists(desk), true);
    assert.deepEqual(await access.staffMemberships(desk.id), []);
    const { rows } = await db.adminPool.query<{ new_values: Json }>(
      `SELECT new_values FROM public.audit_logs WHERE physician_id = $1 AND table_name = 'practice_members'`, [doctor.id]);
    assert.deepEqual(rows.map((row) => row.new_values), [{ practice_id: own.id, closed_with_owner_account: true, office_staff_ended: [desk.id] }]);
  });

  it('asks an owner to hand over a clinic other clinicians work in, and touches nothing', async () => {
    const [doctor, colleague] = [await account(), await account()];
    const own = await clinic([[doctor, 'owner'], [colleague, 'provider']]);
    const { plan } = await clinicPlans(own.id);
    assert.equal(((await (await call(doctor)).json()) as { clinics: Json[] }).clinics[0]?.clinicians, 1);

    const refused = await remove(doctor);
    assert.deepEqual([refused.status, ((await refused.json()) as Json).code], [409, 'clinic_has_clinicians']);
    assert.equal(await exists(doctor), true);
    assert.deepEqual(told, []);

    // The colleague owns it now: the account may go, and the clinic keeps its plan.
    await db.adminPool.query(`UPDATE public.practice_members SET role = CASE user_id WHEN $2 THEN 'owner' ELSE 'admin' END WHERE practice_id = $1`, [own.id, colleague.id]);
    assert.equal((await remove(doctor)).status, 200);
    assert.deepEqual([held.get(plan.id)!.status, held.get(plan.id)!.cancel_at_period_end], ['active', false]);
  });

  it('gives a departed receptionist’s seat to the next in line', async () => {
    const [doctor, first, second] = [await account(), await account(), await account()];
    const own = await clinic([[doctor, 'owner'], [first, 'staff'], [second, 'staff']]);
    await clinicPlans(own.id);
    const covered = async (who: Account) => (await access.staffMemberships(who.id))[0]?.covered;
    assert.deepEqual([await covered(first), await covered(second)], [true, false]);

    assert.equal((await remove(first)).status, 200);
    // Their membership went with the account, and what it held.
    assert.equal((await db.adminPool.query('SELECT 1 FROM public.practice_members WHERE user_id = $1', [first.id])).rows.length, 0);
    assert.equal(await covered(second), true);
    // A receptionist pays for nothing, and closes nothing.
    assert.deepEqual(told, []);
  });

  it('answers only the account itself', async () => {
    assert.equal((await fetch(`${base}/account/delete`)).status, 401);
  });
});
