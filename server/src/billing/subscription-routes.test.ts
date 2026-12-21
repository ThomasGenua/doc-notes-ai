import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type StripeNamespace from 'stripe';

/**
 * The path from a new account to a paid one, against the real routes and
 * schema: the free notes and what ends them, what a lapsed account keeps,
 * checkout, and the webhook that turns a payment into access.
 *
 * Stripe is a stand-in on a loopback port. Nothing here can reach the real
 * one: the key and signing secret below are placeholders that exist only in
 * this process, and the client is pointed at the stand-in before any call.
 *
 * Requires a database, gated like the other route tests.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

const WEBHOOK_SECRET = 'whsec_standin';
const MONTHLY = 'price_standin_monthly';
const YEARLY = 'price_standin_yearly';
const CLINIC = 'price_standin_clinic';
const STAFF = 'price_standin_staff';
// Two free notes, so the cap is reached in a test's worth of requests.
const TRIAL_NOTES = 2;

type Json = Record<string, unknown>;

describe('subscription, trial and Stripe webhook', { skip: !HAS_DB }, () => {
  let api: Server;
  let standIn: Server;
  let base = '';
  let db: typeof import('../db.js');
  let access: typeof import('./access.js');
  let stripeClient: StripeNamespace;
  let issue: (typeof import('../auth/tokens.js'))['issueAccessToken'];

  /** What the stand-in holds, and what it was asked. */
  const subscriptions = new Map<string, Json>();
  const sessions = new Map<string, Json>();
  const requests: Array<{ method: string; path: string; form: URLSearchParams; idempotencyKey: string | undefined }> = [];
  /** Set to have the next checkout fail on Stripe's side. The failure is kept under its idempotency key, as Stripe keeps it. */
  let failNextCheckout = false;
  const failedKeys = new Set<string>();

  const readBody = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString('utf8');
  };

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.STRIPE_SECRET_KEY = 'sk_test_standin';
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.STRIPE_PRO_MONTHLY_PRICE_ID = MONTHLY;
    process.env.STRIPE_PRO_YEARLY_PRICE_ID = YEARLY;
    process.env.STRIPE_CLINIC_MONTHLY_PRICE_ID = CLINIC;
    process.env.STRIPE_CLINIC_STAFF_MONTHLY_PRICE_ID = STAFF;
    process.env.TRIAL_NOTE_LIMIT = String(TRIAL_NOTES);
    process.env.BILLING_PAST_DUE_GRACE_DAYS = '7';

    standIn = createServer((req, res) => {
      void (async () => {
        const path = (req.url ?? '').split('?')[0]!;
        const form = new URLSearchParams(await readBody(req));
        const header = req.headers['idempotency-key'];
        const idempotencyKey = typeof header === 'string' ? header : undefined;
        requests.push({ method: req.method ?? '', path, form, idempotencyKey });
        const send = (status: number, body: Json) => {
          res.writeHead(status, { 'content-type': 'application/json', 'request-id': `req_${randomUUID()}` });
          res.end(JSON.stringify(body));
        };
        const missing = () => send(404, { error: { type: 'invalid_request_error', code: 'resource_missing', message: 'No such object' } });

        if (req.method === 'GET' && path.startsWith('/v1/prices/')) {
          const id = path.split('/').pop()!;
          // Deliberately disagree with migrations: only these prices can be charged.
          const cents = { [MONTHLY]: 6250, [YEARLY]: 62000, [CLINIC]: 9900, [STAFF]: 4600 }[id];
          return cents == null ? missing() : send(200, { id, object: 'price', active: true,
            type: 'recurring', billing_scheme: 'per_unit', currency: 'cad', unit_amount: cents,
            ...(id===MONTHLY && {currency_options:{usd:{unit_amount:4550,unit_amount_decimal:'4550'}}}),
            recurring: { interval: id === YEARLY ? 'year' : 'month', interval_count: 1, usage_type: 'licensed' } });
        }

        if (req.method === 'POST' && path === '/v1/checkout/sessions') {
          if (failNextCheckout && idempotencyKey) {
            failNextCheckout = false;
            failedKeys.add(idempotencyKey);
          }
          if (idempotencyKey && failedKeys.has(idempotencyKey)) return send(500, { error: { type: 'api_error', message: 'Something went wrong on our side' } });
          const customer = form.get('customer');
          if (customer === 'cus_deleted') return missing();
          const id = `cs_test_${randomUUID().replaceAll('-', '')}`;
          return send(200, { id, object: 'checkout.session', url: `https://checkout.stripe.test/pay/${id}` });
        }
        if (req.method === 'GET' && path.startsWith('/v1/checkout/sessions/')) {
          const found = sessions.get(path.split('/').pop()!);
          return found ? send(200, found) : missing();
        }
        if (req.method === 'GET' && path.startsWith('/v1/subscriptions/')) {
          const found = subscriptions.get(path.split('/').pop()!);
          return found ? send(200, found) : missing();
        }
        if (req.method === 'POST' && path === '/v1/billing_portal/sessions') {
          return send(200, { id: 'bps_standin', object: 'billing_portal.session', url: `https://billing.stripe.test/p/${form.get('customer')}` });
        }
        return send(500, { error: { type: 'api_error', message: 'unexpected call' } });
      })();
    });
    await new Promise<void>((r) => standIn.listen(0, '127.0.0.1', r));

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    access = await import('./access.js');
    issue = (await import('../auth/tokens.js')).issueAccessToken;
    const stripeModule = await import('./stripe.js');
    stripeModule.useStripeStandIn({ host: '127.0.0.1', port: (standIn.address() as { port: number }).port, protocol: 'http' });
    stripeClient = stripeModule.stripe()!;

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  beforeEach(() => {
    requests.length = 0;
  });

  after(async () => {
    // Accounts, patients and notes are left in the test database, as the
    // other route tests leave theirs: a patient is archived, never deleted.
    api?.closeAllConnections();
    standIn?.closeAllConnections();
    if (api) await new Promise<void>((r) => api.close(() => r()));
    if (standIn) await new Promise<void>((r) => standIn.close(() => r()));
    await db?.pool?.end();
    await db?.adminPool?.end();
  });

  interface TestAccount { id: string; email: string; token: string; patientId: string }
  async function account(): Promise<TestAccount> {
    const id = randomUUID();
    const patientId = randomUUID();
    const email = `billing-${id}@test.local`;
    await db.withoutActor(async (tx) => {
      await tx.query('INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())', [id, email]);
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'Trial', 'Testpatient')`,
        [patientId, id],
      );
    });
    return { id, email, token: await issue({ userId: id, email }), patientId };
  }

  const call = (token: string, path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
    });
  const post = (token: string, path: string, body: unknown) => call(token, path, { method: 'POST', body: JSON.stringify(body) });
  const status = async (token: string) => (await (await call(token, '/billing/status')).json()) as {
    plans: Array<{ key: string; amount: number; currency: string; interval: string }>;
    subscription: { plan_key: string | null; status: string; cancel_at_period_end: boolean } & Json;
    access: { level: string; reason: string; paymentDueBy: string | null };
    trial: { noteLimit: number; notesUsed: number; notesLeft: number; endedAt: string | null; finishUntil: string | null } | null;
    checkoutAvailable: boolean;
    portalAvailable: boolean;
  };
  const writeNote = (who: TestAccount) =>
    post(who.token, '/data/patient_notes', {
      physician_id: who.id, patient_id: who.patientId, patient_name: 'Trial Testpatient', notes: 'Draft.',
    });

  function subscription(id: string, userId: string | null, over: Json = {}): Json {
    const now = Math.floor(Date.now() / 1000);
    const made = {
      id,
      object: 'subscription',
      customer: `cus_${id}`,
      status: 'active',
      cancel_at_period_end: false,
      canceled_at: null,
      metadata: userId ? { user_id: userId } : {},
      items: { object: 'list', data: [{ id: `si_${id}`, price: { id: MONTHLY }, current_period_start: now - 3600, current_period_end: now + 30 * 86_400 }] },
      ...over,
    };
    subscriptions.set(id, made);
    return made;
  }

  async function deliver(type: string, object: Json, eventId = `evt_standin_${randomUUID()}`, signature?: string) {
    const payload = JSON.stringify({ id: eventId, object: 'event', type, data: { object } });
    const response = await fetch(`${base}/billing/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Stripe-Signature': signature ?? stripeClient.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET }),
      },
      body: payload,
    });
    return { response, eventId, body: (await response.json()) as Json };
  }
  const ledger = async (eventId: string) =>
    (await db.adminPool.query<{ status: string; last_error: string | null }>(
      'SELECT status, last_error FROM public.stripe_webhook_events WHERE event_id = $1',
      [eventId],
    )).rows[0];

  describe('a new account on its free notes', () => {
    it('publishes only checkout amounts for plans on sale, without identifiers or account data', async () => {
      const response = await fetch(`${base}/billing/offer`);
      assert.equal(response.status, 200);
      const quote = (amount: number) => ({ amount, interval: 'month', currency: 'cad' });
      assert.deepEqual(await response.json(), { trialNoteLimit: TRIAL_NOTES, prices: {
        pro_monthly: quote(62.5), clinic_monthly: quote(99), clinic_staff_monthly: quote(46),
      }, regionalPrices:{US:{pro_monthly:{amount:45.5,currency:'usd',interval:'month'}}, GB:{}} });
    });

    it('is told what it has and can use the chart', async () => {
      const doctor = await account();
      const state = await status(doctor.token);
      assert.deepEqual(state.access, { level: 'full', reason: 'trial', paymentDueBy: null });
      assert.deepEqual(state.trial, { noteLimit: TRIAL_NOTES, notesUsed: 0, notesLeft: TRIAL_NOTES, endedAt: null, finishUntil: null });
      assert.deepEqual(state.subscription, {
        plan_key: null, status: 'inactive', current_period_start: null, current_period_end: null, cancel_at_period_end: false,
      });
      assert.equal(state.checkoutAvailable, true);
      assert.equal(state.portalAvailable, false);
      // Migration 0115 sets pro_monthly to 7900 cents and deactivates pro_yearly.
      const catalogue = await db.adminPool.query<{ key: string; amount_cents: number; is_active: boolean }>(
        `SELECT key, amount_cents, is_active FROM public.gptdoc_plans
          WHERE key IN ('pro_monthly', 'pro_yearly') ORDER BY key`,
      );
      assert.deepEqual(catalogue.rows, [
        { key: 'pro_monthly', amount_cents: 7900, is_active: true },
        { key: 'pro_yearly', amount_cents: 50000, is_active: false },
      ]);
      // The plans on sale, in dollars: the screen never does the arithmetic.
      assert.deepEqual(state.plans.map((p) => [p.key, p.amount, p.currency, p.interval]), [
        ['pro_monthly', 62.5, 'cad', 'month'],
      ]);
      assert.equal((await call(doctor.token, '/data/patients?select=id')).status, 200);
    });

    it('writes its free notes, is refused the next one, and can still finish what it wrote', async () => {
      const doctor = await account();
      const first = await writeNote(doctor);
      assert.equal(first.status, 201, await first.clone().text());
      const noteId = ((await first.json()) as Array<{ id: string }>)[0]!.id;
      assert.equal((await status(doctor.token)).trial?.notesLeft, TRIAL_NOTES - 1);
      assert.equal((await writeNote(doctor)).status, 201);

      const refused = await writeNote(doctor);
      assert.equal(refused.status, 402);
      const refusal = (await refused.json()) as Json;
      assert.equal(refusal.code, 'trial_ended');
      assert.equal(refusal.limit, TRIAL_NOTES);

      const state = await status(doctor.token);
      assert.deepEqual(state.access, { level: 'finishing', reason: 'trial_ended', paymentDueBy: null });
      assert.equal(state.trial?.notesLeft, 0);
      assert.ok(state.trial?.endedAt && state.trial.finishUntil);
      assert.equal(
        new Date(state.trial.finishUntil).getTime() - new Date(state.trial.endedAt).getTime(),
        access.TRIAL_FINISHING_DAYS * 86_400_000,
      );

      // What was started can be read and edited; nothing may be sent to the model.
      assert.equal((await call(doctor.token, `/data/patient_notes?select=id&id=eq.${noteId}`)).status, 200);
      const edit = await call(doctor.token, `/data/patient_notes?id=eq.${noteId}`, { method: 'PATCH', body: JSON.stringify({ notes: 'Edited.' }) });
      assert.equal(edit.status, 200, await edit.clone().text());
      const model = await post(doctor.token, '/ai/medical-chat', { message: 'hello' });
      assert.equal(model.status, 402);
      assert.equal(((await model.json()) as Json).code, 'trial_ended');

      // Two weeks on, the window has closed: reading stays, writing does not.
      await db.adminPool.query(
        `UPDATE public.gptdoc_usage_events SET created_at = created_at - interval '15 days' WHERE user_id = $1`,
        [doctor.id],
      );
      assert.equal((await status(doctor.token)).access.level, 'read_only');
      assert.equal((await call(doctor.token, `/data/patient_notes?select=id&id=eq.${noteId}`)).status, 200);
      const late = await call(doctor.token, `/data/patient_notes?id=eq.${noteId}`, { method: 'PATCH', body: JSON.stringify({ notes: 'Too late.' }) });
      assert.equal(late.status, 402);
      assert.equal(((await late.json()) as Json).code, 'trial_ended');
    });

    it('does not hand out the last free note twice when two are saved together', async () => {
      const doctor = await account();
      assert.equal((await writeNote(doctor)).status, 201);
      const both = await Promise.all([writeNote(doctor), writeNote(doctor)]);
      assert.deepEqual(both.map((r) => r.status).sort(), [201, 402]);
    });

    it('counts model calls against an allowance and stops at it', async () => {
      const doctor = await account();
      const allowance = TRIAL_NOTES * access.TRIAL_AI_REQUESTS_PER_NOTE;
      const used = async () =>
        (await db.adminPool.query<{ n: number }>(
          `SELECT COALESCE(sum(units), 0)::int AS n FROM public.gptdoc_usage_events WHERE user_id = $1 AND usage_type = 'ai_request'`,
          [doctor.id],
        )).rows[0]!.n;

      assert.equal(await access.aiAccessRefusal(doctor.id), null);
      assert.equal(await used(), 1);
      // The rest of the allowance, as one row: the count is what matters.
      await db.adminPool.query(
        `INSERT INTO public.gptdoc_usage_events (user_id, plan_key, usage_type, units, status, consumed_at)
         VALUES ($1, 'trial', 'ai_request', $2, 'consumed', now())`,
        [doctor.id, allowance - 1],
      );
      const refusal = await access.aiAccessRefusal(doctor.id);
      assert.equal(refusal?.status, 402);
      assert.equal(refusal?.body.code, 'trial_ai_allowance_used');
      assert.equal(await used(), allowance, 'a refused call is not counted');

      // Model calls are not notes: the free notes are still there to write.
      assert.equal((await status(doctor.token)).trial?.notesLeft, TRIAL_NOTES);
      // And a paying account is never counted.
      await db.adminPool.query(`INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status) VALUES ($1, 'pro_monthly', 'active')`, [doctor.id]);
      assert.equal(await access.aiAccessRefusal(doctor.id), null);
      assert.equal(await used(), allowance);
    });

    it('refuses a model call it would have to pay for before anything is checked or disclosed', async () => {
      const doctor = await account();
      await db.adminPool.query(`INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status) VALUES ($1, 'pro_monthly', 'canceled')`, [doctor.id]);
      for (const path of ['/ai/voice-to-note', '/ai/medical-chat']) {
        const response = await post(doctor.token, path, { transcript: 'x', message: 'x' });
        assert.equal(response.status, 402, path);
        assert.equal(((await response.json()) as Json).code, 'subscription_inactive', path);
      }
      // Refused before the disclosure is written: nothing left, so the trail
      // must not say that something did.
      const disclosed = await db.adminPool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.audit_logs WHERE physician_id = $1 AND action = 'disclose'`,
        [doctor.id],
      );
      assert.equal(disclosed.rows[0]!.n, 0);
    });
  });

  describe('a subscription that is not being paid', () => {
    it('keeps working through a failed renewal for the grace period, then only reads', async () => {
      const doctor = await account();
      await db.adminPool.query(
        `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status, current_period_start)
         VALUES ($1, 'pro_yearly', 'past_due', now() - interval '2 days')`,
        [doctor.id],
      );
      const inGrace = await status(doctor.token);
      assert.equal(inGrace.access.level, 'full');
      assert.equal(inGrace.access.reason, 'subscription');
      assert.ok(inGrace.access.paymentDueBy);
      assert.equal(inGrace.trial, null);
      assert.equal((await writeNote(doctor)).status, 201);

      await db.adminPool.query(`UPDATE public.gptdoc_subscriptions SET current_period_start = now() - interval '8 days' WHERE user_id = $1`, [doctor.id]);
      assert.deepEqual((await status(doctor.token)).access, { level: 'read_only', reason: 'lapsed', paymentDueBy: null });
      assert.equal((await call(doctor.token, '/data/patient_notes?select=id')).status, 200);
      const refused = await writeNote(doctor);
      assert.equal(refused.status, 402);
      assert.equal(((await refused.json()) as Json).code, 'subscription_inactive');
    });

    it('has no second trial after it is cancelled', async () => {
      const doctor = await account();
      await db.adminPool.query(`INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status) VALUES ($1, 'pro_monthly', 'canceled')`, [doctor.id]);
      const state = await status(doctor.token);
      assert.deepEqual(state.access, { level: 'read_only', reason: 'lapsed', paymentDueBy: null });
      assert.equal(state.trial, null);
      assert.equal(state.subscription.status, 'canceled');
    });
  });

  describe('checkout', () => {
    it('opens a Stripe checkout for the account and the plan it chose', async () => {
      const doctor = await account();
      const response = await post(doctor.token, '/billing/checkout', { plan: 'pro_yearly' });
      assert.equal(response.status, 200, await response.clone().text());
      assert.match(((await response.json()) as { url: string }).url, /^https:\/\/checkout\.stripe\.test\/pay\/cs_test_/);

      const sent = requests.find((r) => r.path === '/v1/checkout/sessions')!.form;
      assert.equal(sent.get('mode'), 'subscription');
      assert.equal(sent.get('line_items[0][price]'), YEARLY);
      assert.equal(sent.get('line_items[0][quantity]'), '1');
      // The account travels where only this server's key can have put it.
      assert.equal(sent.get('client_reference_id'), doctor.id);
      assert.equal(sent.get('subscription_data[metadata][user_id]'), doctor.id);
      assert.equal(sent.get('customer_email'), doctor.email);
      assert.equal(sent.get('customer'), null);
      assert.equal(sent.get('success_url'), 'http://localhost:5173/app?billing=success&session_id={CHECKOUT_SESSION_ID}');
      assert.equal(sent.get('cancel_url'), 'http://localhost:5173/app?billing=cancelled');
    });

    it('asks Stripe for the page already open when the same purchase is started again', async () => {
      const doctor = await account();
      const other = await account();
      const keys = async (who: TestAccount, plan: string) => {
        requests.length = 0;
        assert.equal((await post(who.token, '/billing/checkout', { plan })).status, 200);
        return requests.find((r) => r.path === '/v1/checkout/sessions')!.idempotencyKey;
      };
      const first = await keys(doctor, 'pro_monthly');
      assert.match(first ?? '', /^checkout-[0-9a-f]{64}$/);
      // The half hour it is good for can turn over between two calls; the next two are then alike.
      const second = await keys(doctor, 'pro_monthly');
      assert.ok(second === first || (await keys(doctor, 'pro_monthly')) === second);
      // Another plan, or another account, is another page.
      assert.notEqual(await keys(doctor, 'pro_yearly'), second);
      assert.notEqual(await keys(other, 'pro_monthly'), second);
    });

    it('says so when two subscriptions for one account were both paid, and keeps the account covered', async () => {
      const doctor = await account();
      const paidOnce = subscription(`sub_first_${randomUUID()}`, doctor.id);
      assert.equal((await deliver('customer.subscription.created', paidOnce)).body.outcome, 'synced');

      // The page left open in another tab is paid as well, by a second Stripe customer.
      const paidTwice = subscription(`sub_second_${randomUUID()}`, doctor.id);
      const reported = await deliver('customer.subscription.created', paidTwice);
      assert.equal(reported.body.outcome, 'duplicate_subscription');
      assert.deepEqual(await ledger(reported.eventId), { status: 'failed', last_error: 'duplicate_subscription' });
      const sessionId = `cs_test_${randomUUID().replaceAll('-', '')}`;
      sessions.set(sessionId, { id: sessionId, object: 'checkout.session', mode: 'subscription', status: 'complete', client_reference_id: doctor.id, subscription: paidTwice.id });
      assert.deepEqual(await (await post(doctor.token, '/billing/checkout/confirm', { sessionId })).json(), { confirmed: true, duplicate: true });
      assert.equal((await status(doctor.token)).access.reason, 'subscription');

      // By the same Stripe customer the newer one is followed, and it is still two.
      const sameCustomer = subscription(`sub_third_${randomUUID()}`, doctor.id, { customer: paidOnce.customer });
      assert.equal((await deliver('customer.subscription.created', sameCustomer)).body.outcome, 'duplicate_subscription');

      // One of them set to end is one that will be charged, as when somebody changes over by hand.
      subscription(String(sameCustomer.id), doctor.id, { customer: paidOnce.customer, cancel_at_period_end: true });
      assert.equal((await deliver('customer.subscription.updated', sameCustomer)).body.outcome, 'synced');
      const replacement = subscription(`sub_fourth_${randomUUID()}`, doctor.id, { customer: paidOnce.customer });
      assert.equal((await deliver('customer.subscription.created', replacement)).body.outcome, 'synced');

      // Cancelling the extra one does not put it in front of the one that goes on, and end the account with it.
      const cancelled = subscription(String(paidOnce.id), doctor.id, { customer: paidOnce.customer, cancel_at_period_end: true });
      assert.equal((await deliver('customer.subscription.updated', cancelled)).body.outcome, 'ignored_stale');
      const kept = (await db.adminPool.query<{ stripe_subscription_id: string; cancel_at_period_end: boolean }>(
        'SELECT stripe_subscription_id, cancel_at_period_end FROM public.gptdoc_subscriptions WHERE user_id = $1', [doctor.id],
      )).rows[0]!;
      assert.deepEqual([kept.stripe_subscription_id, kept.cancel_at_period_end], [replacement.id, false]);
    });

    it('opens a page after Stripe failed on its own side, instead of repeating the failure for half an hour', async () => {
      const doctor = await account();
      failNextCheckout = true;
      assert.equal((await post(doctor.token, '/billing/checkout', { plan: 'pro_monthly' })).status, 200);
      const asked = requests.filter((r) => r.path === '/v1/checkout/sessions').map((r) => r.idempotencyKey);
      assert.ok(asked.length >= 2);
      assert.notEqual(asked[asked.length - 1], asked[0]);
    });

    it('uses the actual account country and requires a configured regional price',async()=>{
      const doctor=await account();
      await db.withoutActor(tx=>tx.query("INSERT INTO public.profiles(user_id,country) VALUES($1,'US') ON CONFLICT(user_id) DO UPDATE SET country='US'",[doctor.id]));
      assert.equal((await status(doctor.token)).plans.find(p=>p.key==='pro_monthly')?.currency,'usd');
      assert.equal((await post(doctor.token,'/billing/checkout',{plan:'pro_monthly',currency:'cad'})).status,200);
      assert.equal(requests.find(r=>r.path==='/v1/checkout/sessions')!.form.get('currency'),'usd');
      await db.withoutActor(tx=>tx.query("UPDATE public.profiles SET country='GB' WHERE user_id=$1",[doctor.id]));
      assert.equal((await post(doctor.token,'/billing/checkout',{plan:'pro_monthly'})).status,409);
    });

    it('uses one US practice selection for both the quote and the checkout allowlist', async () => {
      const doctor = await account();
      const practice = randomUUID();
      await db.adminPool.query("INSERT INTO public.profiles(user_id,country) VALUES($1,'CA') ON CONFLICT(user_id) DO UPDATE SET country='CA'", [doctor.id]);
      await db.adminPool.query("INSERT INTO public.practices(id,name,country) VALUES($1,'Synthetic clinic','US')", [practice]);
      await db.adminPool.query("INSERT INTO public.practice_members(practice_id,user_id,role) VALUES($1,$2,'owner')", [practice, doctor.id]);
      assert.equal((await status(doctor.token)).plans.find(plan => plan.key === 'pro_monthly')?.currency, 'usd');
      assert.equal((await post(doctor.token, '/billing/checkout', { plan: 'pro_monthly' })).status, 200);
      assert.equal(requests.find(r => r.path === '/v1/checkout/sessions')!.form.get('currency'), 'usd');
    });

    it('charges the monthly price unless the yearly one is asked for, and refuses anything else', async () => {
      const doctor = await account();
      assert.equal((await post(doctor.token, '/billing/checkout', {})).status, 200);
      assert.equal(requests.find((r) => r.path === '/v1/checkout/sessions')!.form.get('line_items[0][price]'), MONTHLY);
      assert.equal((await post(doctor.token, '/billing/checkout', { plan: 'free' })).status, 400);
      assert.equal((await fetch(`${base}/billing/checkout`, { method: 'POST' })).status, 401);
    });

    it('refuses the annual plan when its price is not configured, and still sells monthly', async () => {
      // config is parsed at boot, so clearing the parsed value is the same as
      // this deployment not setting STRIPE_PRO_YEARLY_PRICE_ID at all.
      const { config } = await import('../config.js');
      const yearly = config.STRIPE_PRO_YEARLY_PRICE_ID;
      config.STRIPE_PRO_YEARLY_PRICE_ID = undefined;
      try {
        const doctor = await account();
        const refused = await post(doctor.token, '/billing/checkout', { plan: 'pro_yearly' });
        assert.equal(refused.status, 400);
        assert.match(((await refused.json()) as Json).error as string, /annual plan is not offered/i);
        assert.equal(requests.some((r) => r.path === '/v1/checkout/sessions'), false);

        const monthly = await post(doctor.token, '/billing/checkout', { plan: 'pro_monthly' });
        assert.equal(monthly.status, 200, await monthly.clone().text());
        assert.equal(requests.find((r) => r.path === '/v1/checkout/sessions')!.form.get('line_items[0][price]'), MONTHLY);
      } finally {
        config.STRIPE_PRO_YEARLY_PRICE_ID = yearly;
      }
    });

    it('does not sell a second subscription to an account that has one', async () => {
      const doctor = await account();
      await db.adminPool.query(`INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status) VALUES ($1, 'pro_monthly', 'active')`, [doctor.id]);
      const active = await post(doctor.token, '/billing/checkout', { plan: 'pro_yearly' });
      assert.equal(active.status, 409);
      assert.equal(((await active.json()) as Json).code, 'already_subscribed');

      await db.adminPool.query(`UPDATE public.gptdoc_subscriptions SET status = 'past_due' WHERE user_id = $1`, [doctor.id]);
      const behind = await post(doctor.token, '/billing/checkout', { plan: 'pro_monthly' });
      assert.equal(behind.status, 409);
      assert.equal(((await behind.json()) as Json).code, 'subscription_needs_payment');
      assert.equal(requests.some((r) => r.path === '/v1/checkout/sessions'), false);
    });

    it('reuses the Stripe customer of an account that subscribed before, and recovers when Stripe no longer has it', async () => {
      const doctor = await account();
      await db.adminPool.query(
        `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status, stripe_customer_id) VALUES ($1, 'pro_monthly', 'canceled', $2)`,
        [doctor.id, `cus_returning_${doctor.id}`],
      );
      assert.equal((await post(doctor.token, '/billing/checkout', {})).status, 200);
      const reused = requests.find((r) => r.path === '/v1/checkout/sessions')!.form;
      assert.equal(reused.get('customer'), `cus_returning_${doctor.id}`);
      assert.equal(reused.get('customer_email'), null);

      requests.length = 0;
      await db.adminPool.query(`UPDATE public.gptdoc_subscriptions SET stripe_customer_id = 'cus_deleted' WHERE user_id = $1`, [doctor.id]);
      assert.equal((await post(doctor.token, '/billing/checkout', {})).status, 200);
      const attempts = requests.filter((r) => r.path === '/v1/checkout/sessions').map((r) => r.form);
      assert.equal(attempts.length, 2);
      assert.equal(attempts[1]!.get('customer'), null);
      assert.equal(attempts[1]!.get('customer_email'), doctor.email);
      await db.adminPool.query(`UPDATE public.gptdoc_subscriptions SET stripe_customer_id = NULL WHERE user_id = $1`, [doctor.id]);
    });

    it('applies a payment on return from checkout, for the account that made it and nobody else', async () => {
      const doctor = await account();
      const other = await account();
      const paid = subscription(`sub_return_${randomUUID()}`, doctor.id);
      const sessionId = `cs_test_${randomUUID().replaceAll('-', '')}`;
      sessions.set(sessionId, { id: sessionId, object: 'checkout.session', mode: 'subscription', status: 'complete', client_reference_id: doctor.id, subscription: paid.id });

      const stranger = await post(other.token, '/billing/checkout/confirm', { sessionId });
      assert.equal(stranger.status, 404);
      assert.equal((await status(other.token)).access.reason, 'trial');
      assert.equal((await status(doctor.token)).access.reason, 'trial');

      const mine = await post(doctor.token, '/billing/checkout/confirm', { sessionId });
      assert.equal(mine.status, 200, await mine.clone().text());
      assert.deepEqual(await mine.json(), { confirmed: true });
      const state = await status(doctor.token);
      assert.deepEqual(state.access, { level: 'full', reason: 'subscription', paymentDueBy: null });
      assert.equal(state.subscription.plan_key, 'pro_monthly');
      assert.equal(state.portalAvailable, true);

      assert.equal((await post(doctor.token, '/billing/checkout/confirm', { sessionId: 'cs_test_unknownsession' })).status, 404);
      assert.equal((await post(doctor.token, '/billing/checkout/confirm', { sessionId: '../v1/customers' })).status, 400);
    });

    it('opens the billing portal for an account Stripe knows, and says so when it does not', async () => {
      const doctor = await account();
      const none = await post(doctor.token, '/billing/portal', {});
      assert.equal(none.status, 409);
      assert.equal(((await none.json()) as Json).code, 'no_billing_account');

      await db.adminPool.query(
        `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status, stripe_customer_id) VALUES ($1, 'pro_monthly', 'active', $2)`,
        [doctor.id, `cus_portal_${doctor.id}`],
      );
      const opened = await post(doctor.token, '/billing/portal', {});
      assert.equal(opened.status, 200);
      assert.equal(((await opened.json()) as { url: string }).url, `https://billing.stripe.test/p/cus_portal_${doctor.id}`);
      const sent = requests.find((r) => r.path === '/v1/billing_portal/sessions')!.form;
      assert.equal(sent.get('return_url'), 'http://localhost:5173/app?billing=portal');
    });
  });

  describe('the Stripe webhook', () => {
    it('refuses anything Stripe did not sign', async () => {
      const doctor = await account();
      const paid = subscription(`sub_unsigned_${randomUUID()}`, doctor.id);
      const forged = await deliver('customer.subscription.created', paid, undefined, 't=1,v1=00');
      assert.equal(forged.response.status, 400);
      const unsigned = await fetch(`${base}/billing/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(unsigned.status, 400);
      assert.equal((await status(doctor.token)).access.reason, 'trial');
      assert.equal(await ledger(forged.eventId), undefined);
    });

    it('turns a completed checkout into a subscription, once', async () => {
      const doctor = await account();
      const paid = subscription(`sub_paid_${randomUUID()}`, null);
      const session = { id: 'cs_test_fromwebhook', object: 'checkout.session', mode: 'subscription', subscription: paid.id, client_reference_id: doctor.id };

      const first = await deliver('checkout.session.completed', session);
      assert.equal(first.response.status, 200, JSON.stringify(first.body));
      assert.equal(first.body.outcome, 'synced');
      assert.deepEqual(await ledger(first.eventId), { status: 'processed', last_error: null });

      const state = await status(doctor.token);
      assert.deepEqual(state.access, { level: 'full', reason: 'subscription', paymentDueBy: null });
      assert.equal(state.subscription.status, 'active');
      assert.equal(state.subscription.plan_key, 'pro_monthly');
      assert.ok(state.subscription.current_period_end);
      assert.equal(state.trial, null);
      assert.equal(state.portalAvailable, true);

      // Stripe delivers more than once. The second delivery changes nothing
      // and asks Stripe for nothing.
      requests.length = 0;
      const again = await deliver('checkout.session.completed', session, first.eventId);
      assert.equal(again.response.status, 200);
      assert.equal(again.body.duplicate, true);
      assert.equal(requests.length, 0);
    });

    it('follows the subscription as Stripe holds it now, not as the event described it', async () => {
      const doctor = await account();
      const paid = subscription(`sub_follow_${randomUUID()}`, doctor.id);
      assert.equal((await deliver('customer.subscription.created', paid)).body.outcome, 'synced');

      // A payment-failed event that arrives after the retry succeeded: the
      // event says past_due, Stripe says active, and the account stays active.
      const stale = await deliver('invoice.payment_failed', { id: 'in_1', object: 'invoice', subscription: paid.id });
      assert.equal(stale.body.outcome, 'synced');
      assert.equal((await status(doctor.token)).subscription.status, 'active');

      // The same reference, where newer API versions put it.
      subscriptions.set(paid.id as string, { ...paid, status: 'past_due' });
      const failed = await deliver('invoice.payment_failed', {
        id: 'in_2', object: 'invoice', parent: { subscription_details: { subscription: paid.id } },
      });
      assert.equal(failed.body.outcome, 'synced');
      const behind = await status(doctor.token);
      assert.equal(behind.subscription.status, 'past_due');
      assert.equal(behind.access.level, 'full');
      assert.ok(behind.access.paymentDueBy);

      subscriptions.set(paid.id as string, { ...paid, status: 'canceled', canceled_at: Math.floor(Date.now() / 1000) });
      assert.equal((await deliver('customer.subscription.deleted', { ...paid, status: 'active' })).body.outcome, 'synced');
      const ended = await status(doctor.token);
      assert.equal(ended.subscription.status, 'canceled');
      assert.deepEqual(ended.access, { level: 'read_only', reason: 'lapsed', paymentDueBy: null });
    });

    it('does not let an ended subscription, or one paid by a different customer, replace the one in use', async () => {
      const doctor = await account();
      const old = subscription(`sub_old_${randomUUID()}`, doctor.id, { status: 'canceled' });
      const current = subscription(`sub_current_${randomUUID()}`, doctor.id, { customer: old.customer });
      assert.equal((await deliver('customer.subscription.deleted', old)).body.outcome, 'synced');
      assert.equal((await deliver('customer.subscription.created', current)).body.outcome, 'synced');

      // The ended one's event is delivered late.
      const late = await deliver('customer.subscription.updated', old);
      assert.equal(late.body.outcome, 'ignored_stale');
      assert.equal((await ledger(late.eventId))?.status, 'processed');
      assert.equal((await status(doctor.token)).subscription.status, 'active');

      // Somebody else pays for a subscription and points it at this account.
      const foreign = subscription(`sub_foreign_${randomUUID()}`, null);
      const pointed = await deliver('checkout.session.completed', {
        id: 'cs_test_foreign', object: 'checkout.session', mode: 'subscription', subscription: foreign.id, client_reference_id: doctor.id,
      });
      // Two are being paid for this account, so it is reported. The one in use stays.
      assert.equal(pointed.body.outcome, 'duplicate_subscription');
      const row = (await db.adminPool.query<{ stripe_subscription_id: string }>(
        'SELECT stripe_subscription_id FROM public.gptdoc_subscriptions WHERE user_id = $1', [doctor.id],
      )).rows[0]!;
      assert.equal(row.stripe_subscription_id, current.id);
    });

    it('records what it could not apply, answers Stripe, and applies it when it is sent again', async () => {
      const doctor = await account();
      const unsold = subscription(`sub_unsold_${randomUUID()}`, doctor.id, {
        items: { object: 'list', data: [{ id: 'si_x', price: { id: 'price_somebody_elses' } }] },
      });
      const first = await deliver('customer.subscription.created', unsold);
      assert.equal(first.response.status, 200);
      assert.equal(first.body.outcome, 'unknown_price');
      assert.deepEqual(await ledger(first.eventId), { status: 'failed', last_error: 'unknown_price' });
      assert.equal((await status(doctor.token)).access.reason, 'trial');

      const nobody = await deliver('customer.subscription.created', subscription(`sub_nobody_${randomUUID()}`, randomUUID()));
      assert.equal(nobody.body.outcome, 'unknown_user');

      // The operator fixes the price and resends the event from the dashboard.
      subscriptions.set(unsold.id as string, { ...unsold, items: { object: 'list', data: [{ id: 'si_x', price: { id: YEARLY } }] } });
      const resent = await deliver('customer.subscription.created', unsold, first.eventId);
      assert.equal(resent.body.outcome, 'synced');
      assert.deepEqual(await ledger(first.eventId), { status: 'processed', last_error: null });
      assert.equal((await status(doctor.token)).subscription.plan_key, 'pro_yearly');
    });

    it('leaves an event unacknowledged when Stripe cannot be asked, so it is delivered again', async () => {
      const doctor = await account();
      const paid = subscription(`sub_retry_${randomUUID()}`, doctor.id);
      subscriptions.delete(paid.id as string);

      // Gone from Stripe altogether: nothing to apply, and no point retrying.
      const gone = await deliver('customer.subscription.updated', paid);
      assert.equal(gone.response.status, 200);
      assert.equal(gone.body.outcome, 'missing');
      assert.equal((await ledger(gone.eventId))?.status, 'failed');

      // An event this server has no use for is acknowledged and not fetched.
      requests.length = 0;
      const other = await deliver('customer.created', { id: 'cus_x', object: 'customer' });
      assert.equal(other.body.outcome, 'ignored');
      assert.equal(requests.length, 0);
      assert.equal((await status(doctor.token)).access.reason, 'trial');
    });
  });

  describe('a clinic plan', () => {
    async function clinic(): Promise<{ practiceId: string; name: string; owner: TestAccount; provider: TestAccount; late: TestAccount; staff: TestAccount }> {
      const [owner, provider, late, staff] = [await account(), await account(), await account(), await account()];
      const practiceId = randomUUID();
      const name = `Clinic ${practiceId.slice(0, 8)}`;
      await db.adminPool.query('INSERT INTO public.practices (id, name) VALUES ($1, $2)', [practiceId, name]);
      // Joined in this order; staff never takes a seat.
      for (const [i, [who, role]] of ([[owner, 'owner'], [staff, 'staff'], [provider, 'provider'], [late, 'provider']] as const).entries()) {
        await db.adminPool.query(
          `INSERT INTO public.practice_members (practice_id, user_id, role, joined_at) VALUES ($1, $2, $3, now() - make_interval(days => $4))`,
          [practiceId, who.id, role, 10 - i],
        );
      }
      return { practiceId, name, owner, provider, late, staff };
    }
    const clinicSubscription = (id: string, practiceId: string, seats: number, over: Json = {}) =>
      subscription(id, null, {
        metadata: { practice_id: practiceId },
        items: { object: 'list', data: [{ id: `si_${id}`, quantity: seats, price: { id: CLINIC }, current_period_start: Math.floor(Date.now() / 1000) - 3600, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86_400 }] },
        ...over,
      });
    const clinicOf = async (token: string) => ((await (await call(token, '/billing/status')).json()) as { clinic: Json & {
      coveredBy: string | null; checkoutAvailable: boolean; plan: Json | null; inClinic: boolean;
      practices: Array<{ id: string; role: string; seatsUsed: number; subscription: Json | null }>;
    } }).clinic;

    it('is bought by the owner only, for the clinicians the practice has', async () => {
      const c = await clinic();
      const owned = await clinicOf(c.owner.token);
      assert.equal(owned.checkoutAvailable, true);
      assert.deepEqual(owned.plan && [owned.plan.amount, owned.plan.currency, owned.plan.interval], [99, 'cad', 'month']);
      assert.deepEqual(owned.practices.map((p) => [p.id, p.role, p.seatsUsed, p.subscription]), [[c.practiceId, 'owner', 3, null]]);
      // A provider runs no practice, and may not buy for this one.
      assert.deepEqual((await clinicOf(c.provider.token)).practices, []);
      const refused = await post(c.provider.token, '/billing/clinic/checkout', { practiceId: c.practiceId });
      assert.equal(refused.status, 403);

      const opened = await post(c.owner.token, '/billing/clinic/checkout', { practiceId: c.practiceId });
      assert.equal(opened.status, 200, await opened.clone().text());
      const sent = requests.find((r) => r.path === '/v1/checkout/sessions')!.form;
      assert.equal(sent.get('line_items[0][price]'), CLINIC);
      assert.equal(sent.get('line_items[0][quantity]'), '3');
      assert.equal(sent.get('subscription_data[metadata][practice_id]'), c.practiceId);
      assert.equal(sent.get('client_reference_id'), c.owner.id);
    });

    it('covers the first seats once Stripe reports it paid, and nobody past them', async () => {
      const c = await clinic();
      assert.equal((await status(c.provider.token)).access.reason, 'trial');
      const sub = clinicSubscription(`sub_clinic_${randomUUID()}`, c.practiceId, 2);
      const applied = await deliver('customer.subscription.updated', sub);
      assert.equal(applied.body.outcome, 'synced');

      assert.equal((await status(c.owner.token)).access.reason, 'clinic');
      assert.deepEqual((await status(c.provider.token)).access, { level: 'full', reason: 'clinic', paymentDueBy: null });
      assert.equal((await clinicOf(c.provider.token)).coveredBy, c.name);
      // Third clinician in, two seats: on their own free notes. Staff takes none.
      assert.equal((await status(c.late.token)).access.reason, 'trial');
      assert.equal((await status(c.staff.token)).access.reason, 'trial');

      // A covered clinician writes past the trial's cap, counted to the clinic plan.
      for (let i = 0; i <= TRIAL_NOTES; i += 1) assert.equal((await writeNote(c.provider)).status, 201);
      const { rows } = await db.adminPool.query<{ plan_key: string }>(
        `SELECT DISTINCT plan_key FROM public.gptdoc_usage_events WHERE user_id = $1 AND usage_type = 'ai_note'`, [c.provider.id]);
      assert.deepEqual(rows.map((r) => r.plan_key), ['clinic_monthly']);

      // A seat added in the portal arrives as the quantity.
      clinicSubscription(String(sub.id), c.practiceId, 3);
      await deliver('customer.subscription.updated', sub);
      assert.equal((await status(c.late.token)).access.reason, 'clinic');

      // Not sold twice; managed in the portal instead.
      const again = await post(c.owner.token, '/billing/clinic/checkout', { practiceId: c.practiceId });
      assert.equal(again.status, 409);
      const portal = await post(c.owner.token, '/billing/clinic/portal', { practiceId: c.practiceId });
      assert.equal(portal.status, 200);
      assert.equal((await post(c.provider.token, '/billing/clinic/portal', { practiceId: c.practiceId })).status, 403);

      // Ended: the seats go with it.
      clinicSubscription(String(sub.id), c.practiceId, 3, { status: 'canceled' });
      await deliver('customer.subscription.deleted', sub);
      assert.equal((await status(c.provider.token)).access.reason, 'trial_ended');
    });

    it('sells office staff seats to the owner at the configured staff price, and covers staff once Stripe reports them paid', async () => {
      const c = await clinic();
      const owned = (await (await call(c.owner.token, '/billing/status')).json()) as { clinic: {
        staffPlan: Json | null; staffCheckoutAvailable: boolean;
        practices: Array<{ id: string; staff: { seatsUsed: number; subscription: Json | null } }>;
      } };
      assert.deepEqual(owned.clinic.staffPlan && [owned.clinic.staffPlan.amount, owned.clinic.staffPlan.currency, owned.clinic.staffPlan.interval], [46, 'cad', 'month']);
      assert.equal(owned.clinic.staffCheckoutAvailable, true);
      assert.deepEqual(owned.clinic.practices.map((p) => [p.id, p.staff.seatsUsed, p.staff.subscription]), [[c.practiceId, 1, null]]);

      // The staff member is told where they stand before anything is bought.
      const before = (await (await call(c.staff.token, '/billing/status')).json()) as { frontDesk: { staffOf: Json[] } };
      assert.deepEqual(before.frontDesk.staffOf.map((m) => [m.practiceId, m.state, m.covered]), [[c.practiceId, 'no_plan', false]]);

      assert.equal((await post(c.provider.token, '/billing/clinic/staff/checkout', { practiceId: c.practiceId })).status, 403);
      const opened = await post(c.owner.token, '/billing/clinic/staff/checkout', { practiceId: c.practiceId });
      assert.equal(opened.status, 200, await opened.clone().text());
      const sent = requests.find((r) => r.path === '/v1/checkout/sessions')!.form;
      assert.equal(sent.get('line_items[0][price]'), STAFF);
      assert.equal(sent.get('line_items[0][quantity]'), '1');
      assert.equal(sent.get('subscription_data[metadata][practice_id]'), c.practiceId);

      const now = Math.floor(Date.now() / 1000);
      const seats = subscription(`sub_staff_${randomUUID()}`, null, {
        customer: `cus_practice_${c.practiceId}`,
        metadata: { practice_id: c.practiceId },
        items: { object: 'list', data: [{ id: 'si_staff', quantity: 1, price: { id: STAFF }, current_period_start: now - 3600, current_period_end: now + 30 * 86_400 }] },
      });
      assert.equal((await deliver('customer.subscription.created', seats)).body.outcome, 'synced');

      const covered = (await (await call(c.staff.token, '/billing/status')).json()) as { frontDesk: { staffOf: Json[] }; access: Json };
      assert.deepEqual(covered.frontDesk.staffOf.map((m) => [m.state, m.covered]), [['covered', true]]);
      // A staff seat is the front desk, not the scribe: the account's own plan is unchanged.
      assert.equal(covered.access.reason, 'trial');
      assert.equal((await status(c.provider.token)).access.reason, 'trial');

      // Not sold twice. The practice's one billing account opens the portal for it.
      assert.equal((await post(c.owner.token, '/billing/clinic/staff/checkout', { practiceId: c.practiceId })).status, 409);
      const portal = await post(c.owner.token, '/billing/clinic/portal', { practiceId: c.practiceId });
      assert.equal(portal.status, 200);
      assert.equal(requests.find((r) => r.path === '/v1/billing_portal/sessions')?.form.get('customer'), `cus_practice_${c.practiceId}`);

      // A clinic plan bought afterwards is the same Stripe customer, and finds the practice by it.
      const plan = subscription(`sub_clinic_${randomUUID()}`, null, {
        customer: `cus_practice_${c.practiceId}`,
        items: { object: 'list', data: [{ id: 'si_clinic', quantity: 3, price: { id: CLINIC }, current_period_start: now - 3600, current_period_end: now + 30 * 86_400 }] },
      });
      assert.equal((await deliver('customer.subscription.created', plan)).body.outcome, 'synced');
      assert.equal((await status(c.provider.token)).access.reason, 'clinic');
      assert.equal((await status(c.staff.token)).access.reason, 'trial');

      // Ended: the front desk goes with it.
      subscription(String(seats.id), null, { ...seats, status: 'canceled' });
      await deliver('customer.subscription.deleted', seats);
      const ended = (await (await call(c.staff.token, '/billing/status')).json()) as { frontDesk: { staffOf: Json[] } };
      assert.deepEqual(ended.frontDesk.staffOf.map((m) => [m.state, m.covered]), [['ended', false]]);
    });

    it('can be bought by a clinician who gave no clinic name at setup, once they name one', async () => {
      const doctor = await account();
      await db.adminPool.query("INSERT INTO public.profiles (user_id, country) VALUES ($1, 'CA') ON CONFLICT (user_id) DO UPDATE SET country = 'CA'", [doctor.id]);
      const before = await clinicOf(doctor.token);
      assert.deepEqual([before.inClinic, before.practices], [false, []]);

      assert.equal((await post(doctor.token, '/billing/clinic', { name: ' ' })).status, 400);
      assert.equal((await post(doctor.token, '/billing/clinic', { name: 'Birch Clinic', country: 'US' })).status, 400);
      assert.equal((await fetch(`${base}/billing/clinic`, { method: 'POST' })).status, 401);

      // Pressed twice: one clinic.
      const made = await Promise.all([post(doctor.token, '/billing/clinic', { name: ' Birch Clinic ' }), post(doctor.token, '/billing/clinic', { name: 'Birch Clinic' })]);
      assert.deepEqual(made.map((r) => r.status).sort(), [201, 409]);
      const clinicMade = (await made.find((r) => r.status === 201)!.json()) as { id: string; name: string };
      assert.equal(clinicMade.name, 'Birch Clinic');
      const after = await clinicOf(doctor.token);
      assert.equal(after.inClinic, true);
      assert.deepEqual(after.practices.map((p) => [p.id, p.role, p.seatsUsed]), [[clinicMade.id, 'owner', 1]]);
      const row = (await db.adminPool.query<{ country: string; created_by: string }>('SELECT country, created_by FROM public.practices WHERE id = $1', [clinicMade.id])).rows[0]!;
      assert.deepEqual([row.country, row.created_by], ['CA', doctor.id]);

      // And there is something to buy both plans for.
      assert.equal((await post(doctor.token, '/billing/clinic/checkout', { practiceId: clinicMade.id })).status, 200);
      assert.equal((await post(doctor.token, '/billing/clinic/staff/checkout', { practiceId: clinicMade.id })).status, 200);

      // A member of somebody else's clinic, office staff included, does not make another here.
      const c = await clinic();
      for (const who of [c.provider, c.staff]) {
        assert.equal((await clinicOf(who.token)).inClinic, true);
        assert.equal((await post(who.token, '/billing/clinic', { name: 'Another Clinic' })).status, 409);
      }
    });

    it('records a clinic plan that names no practice, and grants nothing', async () => {
      const sub = clinicSubscription(`sub_clinic_${randomUUID()}`, randomUUID(), 5);
      const result = await deliver('customer.subscription.updated', sub);
      assert.equal(result.body.outcome, 'unknown_practice');
      assert.deepEqual(await ledger(result.eventId), { status: 'failed', last_error: 'unknown_practice' });
    });
  });
});
