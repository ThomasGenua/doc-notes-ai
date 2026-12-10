import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import express from 'express';
import Stripe from 'stripe';
import type { Mail } from '../email/mailer.js';

Object.assign(process.env, {
  DATABASE_URL: 'postgres://unused@127.0.0.1:1/unused', DATABASE_ADMIN_URL: 'postgres://unused@127.0.0.1:1/unused',
  JWT_SIGNING_KEY: 'synthetic-billing-test-signing-material',
  STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
  STRIPE_ADMIN_YEARLY_PRICE_ID: 'price_staff_fixture', APP_URL: 'https://app.example.test',
});
const { adminPool } = await import('../db.js');
const { billingWebhookRoutes } = await import('./routes.js');

describe('signed billing webhooks', () => {
  const stripe = new Stripe('sk_test_fixture');
  const end = Math.floor(Date.now() / 1000) + 3 * 86400;
  const user = '00000000-0000-4000-8000-000000000001';
  const email = 'billing-fixture@example.test';
  const sub = {
    id: 'sub_fixture', customer: 'cus_fixture', metadata: { gptdoc_user_id: user },
    status: 'trialing', trial_end: end, cancel_at_period_end: false, cancel_at: null,
    items: { data: [{ price: { id: 'price_staff_fixture' }, current_period_end: end }] },
  };
  let api: Server;
  let url: string;
  let projection: unknown[];
  let currentId: string | undefined;
  let failMail = false;
  const events = new Map<string, string>();
  const deliveries: { mail: Mail; key?: string | undefined }[] = [];
  const logs: unknown[][] = [];

  function query(sql: string, args: unknown[] = []) {
    const first = String(args[0]);
    if (sql.includes('INSERT INTO public.stripe_webhook_events')) {
      if (events.get(first) === 'processed') return { rows: [] };
      events.set(first, sql.includes("'failed','Processing failed'") ? 'failed' : 'processing');
      return { rows: [{ event_id: first }] };
    }
    if (sql.includes('UPDATE public.stripe_webhook_events')) events.set(first, 'processed');
    if (sql.includes('SELECT user_id FROM public.gptdoc_subscriptions')) return { rows: first === sub.customer ? [{ user_id: user }] : [] };
    if (sql.includes('SELECT stripe_customer_id, stripe_subscription_id')) {
      return { rows: currentId ? [{ stripe_customer_id: sub.customer, stripe_subscription_id: currentId }] : [] };
    }
    if (sql.includes('INSERT INTO public.gptdoc_subscriptions')) { projection = args; currentId = String(args[3]); }
    if (sql.includes('SELECT email FROM public.users')) return { rows: [{ email }] };
    return { rows: [] };
  }
  async function deliver(id: string, type: string, object: object) {
    const payload = JSON.stringify({ id, type, data: { object } });
    const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_fixture' });
    return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': signature }, body: payload });
  }
  before(async () => {
    mock.method(adminPool, 'query', query);
    mock.method(adminPool, 'connect', async () => ({ query, release() {} }));
    mock.method(stripe.subscriptions, 'retrieve', async () => sub);
    mock.method(stripe.subscriptions, 'list', async () => ({ data: [sub] }));
    mock.method(stripe.invoices, 'createPreview', async (args: Stripe.InvoiceCreatePreviewParams) => {
      assert.deepEqual(args, { customer: sub.customer, subscription: sub.id });
      return { currency: 'cad', amount_due: 50400 }; // Synthetic discount on the CAD 560 plan.
    });
    const app = express();
    app.use((req, _res, next) => { Object.assign(req, { log: { error: (...args: unknown[]) => logs.push(args) } }); next(); });
    billingWebhookRoutes(app, () => stripe, async (mail, key) => {
      if (failMail) throw new Error('provider echoed ' + email + ' synthetic-private-value');
      deliveries.push({ mail, key });
    });
    api = createServer(app);
    await new Promise<void>(resolve => api.listen(0, '127.0.0.1', resolve));
    url = 'http://127.0.0.1:' + (api.address() as AddressInfo).port + '/billing/webhook';
  });
  beforeEach(() => {
    sub.status = 'trialing'; sub.cancel_at_period_end = false; sub.trial_end = end;
    failMail = false; projection = []; currentId = undefined;
    events.clear(); deliveries.length = 0; logs.length = 0;
  });
  after(async () => {
    await new Promise<void>(resolve => api.close(() => resolve()));
    mock.restoreAll();
    await adminPool.end();
  });

  it('stores the Stripe trial end and reconciles conversion, delinquency and cancellation', async () => {
    for (const [status, type] of [
      ['trialing', 'customer.subscription.created'], ['active', 'customer.subscription.updated'],
      ['past_due', 'invoice.payment_failed'], ['canceled', 'customer.subscription.deleted'],
    ] as const) {
      sub.status = status;
      const object = type === 'invoice.payment_failed'
        ? { customer: sub.customer, parent: { subscription_details: { subscription: sub.id } } } : sub;
      assert.equal((await deliver('evt_' + status, type, object)).status, 200);
      assert.equal(projection[1], 'admin_yearly');
      assert.equal(projection[5], status);
      assert.deepEqual(projection[10], new Date(end * 1000));
    }
    await deliver('evt_delayed', 'customer.subscription.updated', { ...sub, status: 'trialing' });
    assert.equal(projection[5], 'canceled');
    await deliver('evt_prior', 'customer.subscription.deleted', { ...sub, id: 'sub_older' });
    assert.equal(projection[3], sub.id);
  });

  it('ignores failed invoices for unrelated customers on the same Stripe account', async () => {
    const invoice = { customer: 'cus_unrelated', parent: { subscription_details: { subscription: 'sub_unrelated' } } };
    assert.equal((await deliver('evt_unrelated', 'invoice.payment_failed', invoice)).status, 200);
    assert.deepEqual(projection, []);
  });

  it('sends one bilingual reminder with the next invoice amount, date, plan and app link', async () => {
    const type = 'customer.subscription.trial_will_end';
    assert.equal((await deliver('evt_reminder', type, sub)).status, 200);
    assert.deepEqual(await (await deliver('evt_reminder', type, sub)).json(), { duplicate: true, received: true });
    assert.equal(deliveries.length, 1);
    const { mail, key } = deliveries[0]!;
    assert.equal(key, 'gptdoc-trial-ending/evt_reminder');
    assert.equal(mail.to, email);
    assert.match(mail.text, /Admin staff annual/);
    assert.match(mail.text, /forfait annuel pour le personnel administratif/);
    assert.match(mail.text, /CAD\s*504\.00/);
    assert.ok(mail.text.includes(new Date(end * 1000).toLocaleDateString('en-CA', { dateStyle: 'long', timeZone: 'UTC' })));
    assert.ok(mail.text.includes('https://app.example.test/app?view=subscription'));
    assert.equal(events.get('evt_reminder'), 'processed');
    assert.equal(logs.length, 0);
  });

  it('skips stale or canceling trials and retries delivery failures without logging the mail or provider error', async () => {
    const type = 'customer.subscription.trial_will_end';
    sub.cancel_at_period_end = true;
    await deliver('evt_canceling', type, sub);
    sub.cancel_at_period_end = false;
    await deliver('evt_extended', type, { ...sub, trial_end: end - 86400 });
    assert.equal(deliveries.length, 0);

    failMail = true;
    assert.equal((await deliver('evt_retry', type, sub)).status, 500);
    assert.equal(events.get('evt_retry'), 'failed');
    assert.deepEqual(logs, [[{ stripeEventId: 'evt_retry', stripeEventType: type }, 'Stripe webhook processing failed']]);
    failMail = false;
    assert.equal((await deliver('evt_retry', type, sub)).status, 200);
    assert.equal(deliveries.length, 1);
    assert.equal(events.get('evt_retry'), 'processed');
  });
});
