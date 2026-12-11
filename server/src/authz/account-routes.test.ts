import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import express from 'express';
import pino from 'pino';
import Stripe from 'stripe';

// This file runs in its own node:test process. Only the browser-to-API leg
// uses HTTP. The database, Stripe, and model transport are synthetic.
Object.assign(process.env, {
  DATABASE_URL: 'postgres://unused:unused@127.0.0.1:1/unused',
  DATABASE_ADMIN_URL: 'postgres://unused:unused@127.0.0.1:1/unused',
  JWT_SIGNING_KEY: 'synthetic-test-signing-material-32-bytes',
  AI_GATEWAY_URL: 'https://synthetic-gateway.invalid/v1/chat/completions',
  AI_GATEWAY_API_KEY: 'synthetic', OPENAI_API_KEY: 'synthetic', ANTHROPIC_API_KEY: '',
  AI_CLINICAL_FUNCTIONS_ENABLED: 'true',
  STRIPE_SECRET_KEY: 'sk_test_synthetic', STRIPE_WEBHOOK_SECRET: 'whsec_synthetic',
  STRIPE_PRO_MONTHLY_PRICE_ID: 'price_test_dm', STRIPE_PRO_YEARLY_PRICE_ID: 'price_test_dy',
  STRIPE_ADMIN_MONTHLY_PRICE_ID: 'price_test_sm', STRIPE_ADMIN_YEARLY_PRICE_ID: 'price_test_sy',
});
delete process.env.BILLING_TRIAL_DAYS; // Exercise the validated default in this isolated test process.
const { pool, adminPool } = await import('../db.js');
const { config } = await import('../config.js');
const { issueAccessToken } = await import('../auth/tokens.js');
const { aiRoutes } = await import('../ai/routes.js');
const { transcribeRoutes } = await import('../ai/transcribe.js');
const { aiConsentRoutes } = await import('../ai/consent-routes.js');
const { storageRoutes } = await import('../storage/routes.js');
const { dataRoutes } = await import('../data/routes.js');
const { rpcRoutes } = await import('../data/rpc.js');
const { billingRoutes } = await import('../billing/routes.js');
const { plansForAccount } = await import('../billing/plans.js');

type Role = 'doctor' | 'admin_staff';
const ids = { doctor: randomUUID(), admin_staff: randomUUID() };
const patientId = randomUUID();
const tokens = { doctor: '', admin_staff: '' };
const prices = { pro_monthly: 'price_test_dm', pro_yearly: 'price_test_dy', admin_monthly: 'price_test_sm', admin_yearly: 'price_test_sy' };
const httpFetch = globalThis.fetch;
let api: Server;
let stripe: Stripe;
let origin = '';
let modelCalls = 0;
let gateStatus = 'active';
let lastCheckout: Stripe.Checkout.SessionCreateParams;
let billingRow: object | undefined;
let remoteHistory: Array<{ status: string }> = [];
let pendingSessions: Array<Partial<Stripe.Checkout.Session>> = [];
const expired: string[] = [];
const trialHistory = { plan_key: 'pro_monthly', status: 'incomplete', stripe_customer_id: 'cus_synthetic', stripe_subscription_id: null, trial_used_at: null };
const purchases: Array<{ price?: string | undefined; plan?: string | undefined }> = [];

function rows(items: object[] = []) { return { rows: items, rowCount: items.length }; }
async function query(sql: string, args: unknown[] = []) {
  const role = args[0] === ids.admin_staff ? 'admin_staff' : 'doctor';
  if (sql.includes('SELECT is_active,platform_role')) return rows([{ is_active: true, platform_role: role }]);
  if (sql.includes('SELECT u.platform_role, s.status')) return rows([{ platform_role: role, status: gateStatus, plan_key: plansForAccount(role)[0] }]);
  if (sql.includes('FROM public.gptdoc_subscriptions WHERE user_id')) return rows(billingRow ? [billingRow] : []);
  if (sql.includes('WITH subscription AS')) return rows([{ plan_key: plansForAccount(role)[0], usage_limit: null, used: 0 }]);
  if (sql.includes('FROM public.gptdoc_plans WHERE')) return rows((args[0] as string[]).map(key => ({ key, currency: 'cad', features: [] })));
  if (sql.includes('FROM public.patients WHERE') && args[0] === patientId) return rows([{ id: patientId }]);
  if (sql.includes('AS row FROM public.')) return rows([{ row: { id: patientId } }]);
  return rows();
}

function call(role: Role, endpoint: string, body?: object | FormData, method = body ? 'POST' : 'GET') {
  const headers = new Headers({ Authorization: 'Bearer ' + tokens[role] });
  if (body instanceof FormData) return httpFetch(origin + endpoint, { method, headers, body });
  headers.set('Content-Type', 'application/json');
  return httpFetch(origin + endpoint, { method, headers, ...(body && { body: JSON.stringify(body) }) });
}

describe('individual account permissions on the V1 HTTP routes', () => {
  before(async () => {
    for (const role of ['doctor', 'admin_staff'] as const) {
      tokens[role] = await issueAccessToken({ userId: ids[role], email: role + '@example.test' });
    }
    for (const db of new Set([pool, adminPool])) {
      mock.method(db, 'query', query);
      mock.method(db, 'connect', async () => ({ query, release() {} }));
    }
    mock.method(globalThis, 'fetch', async (url: string | URL) => {
      assert.equal(new URL(url).hostname, 'synthetic-gateway.invalid');
      modelCalls++;
      const content = JSON.stringify({ subjective: 'Synthetic history', objective: 'Not documented',
        assessment: 'Not documented', plan: 'Not documented', ohip_diagnostic_codes: [] });
      return Response.json({ text: 'Synthetic response', choices: [{ message: { content } }] });
    });
    stripe = new Stripe('sk_test_synthetic');
    mock.method(stripe.customers, 'create', async () => ({ id: 'cus_test_synthetic' }));
    mock.method(stripe.customers, 'retrieve', async () => ({ id: 'cus_synthetic' }));
    mock.method(stripe.subscriptions, 'list', () => remoteHistory);
    mock.method(stripe.checkout.sessions, 'list', () => pendingSessions);
    mock.method(stripe.checkout.sessions, 'expire', async (id: string) => { expired.push(id); });
    mock.method(stripe.checkout.sessions, 'create', async (params: Stripe.Checkout.SessionCreateParams) => {
      lastCheckout = params;
      purchases.push({ price: params.line_items?.[0]?.price, plan: String(params.metadata?.gptdoc_plan) });
      return { url: 'https://checkout.example.test/synthetic' };
    });
  });
  beforeEach(async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.log = pino({ enabled: false }); next(); });
    for (const mount of [aiRoutes, transcribeRoutes, aiConsentRoutes, storageRoutes, rpcRoutes, dataRoutes]) mount(app);
    billingRoutes(app, () => stripe);
    api = createServer(app);
    await new Promise<void>(resolve => api.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + (api.address() as AddressInfo).port;
  });
  afterEach(async () => { if (api) await new Promise<void>(resolve => api.close(() => resolve())); });
  after(async () => {
    mock.restoreAll();
    await Promise.all([...new Set([pool, adminPool])].map(db => db.end()));
  });

  it('streams Anthropic SSE over HTTP when OpenAI fails before the first content frame', async t => {
    const previous = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = 'synthetic';
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string | URL) => {
      const host = new URL(url).hostname;
      calls.push(host);
      return host === 'synthetic-gateway.invalid'
        ? new Response('data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n')
        : new Response('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Synthetic stream"}}\n\n'
          + 'data: {"type":"message_stop"}\n\n');
    });
    try {
      const response = await call('doctor', '/ai/medical-chat', { message: 'Synthetic question' });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
      assert.equal(await response.text(), 'data: {"choices":[{"delta":{"content":"Synthetic stream"}}]}\n\ndata: [DONE]\n\n');
      assert.deepEqual(calls, ['synthetic-gateway.invalid', 'api.anthropic.com']);
    } finally {
      if (previous === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = previous;
    }
  });

  it('serves the same validated note contract after failover and reports configuration without keys', async t => {
    const envKeys = ['OPENAI_API_KEY', 'AI_GATEWAY_API_KEY', 'AI_GATEWAY_URL', 'ANTHROPIC_API_KEY', 'AI_PROVIDER_ORDER'];
    const saved = envKeys.map(key => process.env[key]);
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string | URL) => {
      const host = new URL(url).hostname;
      calls.push(host);
      if (host === 'synthetic-gateway.invalid') return new Response(null, { status: 429 });
      assert.equal(host, 'api.anthropic.com');
      return Response.json({ content: [{ type: 'text', text: JSON.stringify({
        subjective: 'Synthetic history', objective: 'Not documented', assessment: 'Synthetic assessment',
        plan: 'Synthetic plan', ohip_diagnostic_codes: ['002', 'unknown'],
      }) }] });
    });
    try {
      process.env.ANTHROPIC_API_KEY = 'synthetic';
      process.env.AI_PROVIDER_ORDER = 'openai,anthropic';
      const boundary = await call('doctor', '/ai/boundary', undefined, 'GET');
      assert.deepEqual(((await boundary.json()) as { providers: object }).providers, { openai: true, anthropic: true });
      const body = { transcript: 'Synthetic history', aiConsent: true };
      for (const expected of [['synthetic-gateway.invalid', 'api.anthropic.com'], ['api.anthropic.com']]) {
        calls.length = 0;
        const response = await call('doctor', '/ai/voice-to-note', body);
        assert.equal(response.status, 200);
        const data = await response.json() as { content: string };
        assert.match(data.content, /Suggested OHIP diagnostic codes/);
        assert.doesNotMatch(data.content, /unknown/);
        assert.deepEqual(calls, expected);
        delete process.env.AI_GATEWAY_URL;
      }
      delete process.env.ANTHROPIC_API_KEY;
      calls.length = 0;
      const missing = await call('doctor', '/ai/voice-to-note', body);
      assert.equal(missing.status, 503);
      assert.deepEqual(await missing.json(), { error: 'AI service is not configured' });
      assert.deepEqual(calls, []);
    } finally {
      envKeys.forEach((key, i) => {
        if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i];
      });
    }
  });

  it('refuses staff scribe, consent, signing, prescriptions and clinical AI before any provider call', async () => {
    const beforeCalls = modelCalls;
    for (const [endpoint, method, body] of [
      ['/transcribe-audio', 'POST', {}], ['/storage/upload-url', 'POST', { fileName: 'synthetic.wav', contentType: 'audio/wav' }],
      ['/ai/boundary', 'GET', undefined], ['/patients/' + patientId + '/ai-consent', 'POST', { action: 'granted' }],
      ['/data/patient_notes?id=eq.' + patientId, 'PATCH', { status: 'approved' }],
      ['/data/patient_notes', 'POST', [{ status: 'draft' }, { status: 'approved' }]],
      ['/data/patient_notes', 'POST', { patient_name: 'Synthetic reference' }],
      ['/data/prescriptions', 'POST', {}], ['/rpc/create_prescription_with_override', 'POST', { p_prescription: {} }],
      ['/rpc/cosign_note', 'POST', { p_note_id: patientId }], ['/ai/medical-chat', 'POST', { messages: [] }],
      ['/ai/treatment-suggestions', 'POST', {}],
    ] as const) {
      const result = await call('admin_staff', endpoint, body, method);
      assert.equal(result.status, 403, endpoint);
      assert.equal(((await result.json()) as { code: string }).code, 'account_capability_required', endpoint);
    }
    assert.equal(modelCalls, beforeCalls);
  });

  it('allows a doctor to transcribe synthetic silence, read consent, sign and prescribe', async () => {
    const wav = Buffer.alloc(46);
    wav.write('RIFF'); wav.writeUInt32LE(38, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
    wav.write('data', 36); wav.writeUInt32LE(2, 40);
    const form = new FormData();
    form.set('file', new Blob([wav], { type: 'audio/wav' }), 'silence.wav');
    form.set('aiConsent', 'true');
    assert.equal((await call('doctor', '/transcribe-audio', form)).status, 200);
    assert.equal((await call('doctor', '/patients/' + patientId + '/ai-consent')).status, 200);
    assert.equal((await call('doctor', '/rpc/cosign_note', { p_note_id: patientId })).status, 200);
    assert.equal((await call('doctor', '/rpc/create_prescription_with_override', { p_prescription: {} })).status, 200);
  });

  it('only sends staff typed note text after validating the shape and patient ownership', async () => {
    const endpoint = '/ai/regenerate-soap-from-transcript';
    const source = { note: 'Synthetic office note', patientId };
    const beforeCalls = modelCalls;
    assert.equal((await call('admin_staff', endpoint, { ...source, transcript: 'synthetic', aiConsent: true })).status, 400);
    assert.equal((await call('admin_staff', endpoint, { ...source, patientId: randomUUID() })).status, 403);
    assert.equal(modelCalls, beforeCalls);
    assert.equal((await call('admin_staff', endpoint, source)).status, 200);
    assert.equal((await call('admin_staff', '/ai/refine-note', { ...source, instruction: 'Shorten wording' })).status, 200);
    assert.equal(modelCalls, beforeCalls + 2);
    assert.equal((await call('doctor', endpoint, source)).status, 403);
  });

  for (const role of ['doctor', 'admin_staff'] as const) {
    it('lists and checks out only the two prices for ' + role, async () => {
      const status = await call(role, '/billing/status');
      assert.equal(status.status, 200);
      assert.deepEqual(((await status.json()) as { plans: { key: string }[] }).plans.map(p => p.key), plansForAccount(role));
      for (const key of plansForAccount(role)) {
        assert.equal((await call(role, '/billing/checkout', { plan: key })).status, 200);
        assert.deepEqual(purchases.at(-1), { price: prices[key], plan: key });
        assert.equal(lastCheckout.mode, 'subscription');
        assert.deepEqual(lastCheckout.payment_method_types, ['card']);
        assert.equal(lastCheckout.payment_method_collection, 'always');
        assert.equal(lastCheckout.subscription_data?.trial_period_days, 7);
        assert.deepEqual(lastCheckout.subscription_data?.trial_settings, { end_behavior: { missing_payment_method: 'cancel' } });
      }
      const beforePurchases = purchases.length;
      for (const key of plansForAccount(role === 'doctor' ? 'admin_staff' : 'doctor')) {
        assert.equal((await call(role, '/billing/checkout', { plan: key })).status, 403);
      }
      assert.equal(purchases.length, beforePurchases);
    });
  }
  it('applies the server trial duration, including zero, regardless of client fields', async () => {
    try {
      for (const days of [14, 0]) {
        config.BILLING_TRIAL_DAYS = days;
        const status = await call('doctor', '/billing/status');
        assert.equal((await status.json() as { trialDays: number }).trialDays, days);
        assert.equal((await call('doctor', '/billing/checkout', { trial_period_days: 99, trialDays: 99 })).status, 200);
        assert.equal(lastCheckout.subscription_data?.trial_period_days, days || undefined);
        assert.equal(Boolean(lastCheckout.subscription_data?.trial_settings), Boolean(days));
        assert.equal(lastCheckout.payment_method_collection, 'always');
      }
    } finally { config.BILLING_TRIAL_DAYS = 7; }
  });

  it('denies a repeat trial from either durable local history or previous Stripe subscriptions', async () => {
    try {
      for (const local of [true, false]) {
        billingRow = { ...trialHistory, trial_used_at: local ? new Date() : null };
        remoteHistory = local ? [] : [{ status: 'canceled' }];
        assert.equal(((await (await call('doctor', '/billing/status')).json()) as { trialDays: number }).trialDays, 0);
        assert.equal((await call('doctor', '/billing/checkout', { plan: 'pro_yearly', trial: true })).status, 200);
        assert.equal(lastCheckout.subscription_data?.trial_period_days, undefined);
        assert.equal(lastCheckout.subscription_data?.trial_settings, undefined);
      }
      remoteHistory = [{ status: 'trialing' }];
      assert.equal((await call('doctor', '/billing/checkout', {})).status, 409);
    } finally { billingRow = undefined; remoteHistory = []; }
  });

  it('returns the stored trial end and portal availability for each account type', async () => {
    const end = '2030-06-15T12:00:00.000Z';
    try {
      for (const role of ['doctor', 'admin_staff'] as const) {
        billingRow = { ...trialHistory, status: 'trialing', plan_key: plansForAccount(role)[1], stripe_subscription_id: 'sub_fixture', trial_end: end };
        const response = await call(role, '/billing/status');
        const data = await response.json() as { subscription: { trial_end: string }; trialDays: number; portalAvailable: boolean };
        assert.equal(data.subscription.trial_end, end);
        assert.equal(data.trialDays, 0);
        assert.equal(data.portalAvailable, true);
        assert.equal((await call(role, '/billing/checkout', {})).status, 409);
      }
    } finally { billingRow = undefined; }
  });

  it('reuses an abandoned trial checkout and expires its link before switching plans', async () => {
    const session = { id: 'cs_synthetic', mode: 'subscription' as const, url: 'https://checkout.example.test/open', client_reference_id: ids.doctor,
      metadata: { gptdoc_plan: 'pro_monthly', gptdoc_trial_days: '7', gptdoc_price_id: prices.pro_monthly } };
    billingRow = trialHistory;
    pendingSessions = [session];
    remoteHistory = [{ status: 'incomplete_expired' }];
    try {
      const beforePurchases = purchases.length;
      const same = await call('doctor', '/billing/checkout', { plan: 'pro_monthly' });
      assert.deepEqual(await same.json(), { url: session.url });
      assert.equal(purchases.length, beforePurchases);
      assert.equal((await call('doctor', '/billing/checkout', { plan: 'pro_yearly' })).status, 200);
      assert.deepEqual(expired, [session.id]);
      assert.equal(lastCheckout.subscription_data?.trial_period_days, 7);
    } finally { billingRow = undefined; remoteHistory = []; pendingSessions = []; }
  });

  it('admits trialing accounts and refuses incomplete and canceled accounts on a paid route', async () => {
    try {
      for (const state of ['trialing', 'incomplete', 'canceled']) {
        gateStatus = state;
        const response = await call('doctor', '/data/patients?select=id');
        assert.equal(response.status, state === 'trialing' ? 200 : 402);
      }
    } finally { gateStatus = 'active'; }
  });

  it('keeps the legacy doctor checkout working with missing staff prices', async () => {
    config.STRIPE_ADMIN_YEARLY_PRICE_ID = undefined;
    config.STRIPE_PRO_MONTHLY_PRICE_ID = undefined;
    config.STRIPE_PRO_PRICE_ID = prices.pro_monthly;
    const staff = await call('admin_staff', '/billing/checkout', {});
    assert.equal(staff.status, 503);
    assert.match(((await staff.json()) as { error: string }).error, /Admin staff/);
    assert.equal((await call('doctor', '/billing/checkout', {})).status, 200);
    assert.deepEqual(purchases.at(-1), { price: prices.pro_monthly, plan: 'pro_monthly' });
  });
});
