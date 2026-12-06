import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it, mock } from 'node:test';
import express from 'express';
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
let origin = '';
let modelCalls = 0;
const purchases: Array<{ price?: string | undefined; plan?: string | undefined }> = [];

function rows(items: object[] = []) { return { rows: items, rowCount: items.length }; }
async function query(sql: string, args: unknown[] = []) {
  const role = args[0] === ids.admin_staff ? 'admin_staff' : 'doctor';
  if (sql.includes('SELECT is_active,platform_role')) return rows([{ is_active: true, platform_role: role }]);
  if (sql.includes('SELECT u.platform_role, s.status')) return rows([{ platform_role: role, status: 'active', plan_key: plansForAccount(role)[0] }]);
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
      return Response.json({ text: 'Synthetic response', choices: [{ message: { content: 'Synthetic structured draft' } }] });
    });
    const stripe = new Stripe('sk_test_synthetic');
    mock.method(stripe.customers, 'create', async () => ({ id: 'cus_test_synthetic' }));
    mock.method(stripe.checkout.sessions, 'create', async (params: Stripe.Checkout.SessionCreateParams) => {
      purchases.push({ price: params.line_items?.[0]?.price, plan: String(params.metadata?.gptdoc_plan) });
      return { url: 'https://checkout.example.test/synthetic' };
    });
    const app = express();
    app.use(express.json());
    for (const mount of [aiRoutes, transcribeRoutes, aiConsentRoutes, storageRoutes, rpcRoutes, dataRoutes]) mount(app);
    billingRoutes(app, () => stripe);
    api = createServer(app);
    await new Promise<void>(resolve => api.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + (api.address() as AddressInfo).port;
  });
  after(async () => {
    mock.restoreAll();
    if (api) await new Promise<void>(resolve => api.close(() => resolve()));
    await Promise.all([...new Set([pool, adminPool])].map(db => db.end()));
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
      }
      const beforePurchases = purchases.length;
      for (const key of plansForAccount(role === 'doctor' ? 'admin_staff' : 'doctor')) {
        assert.equal((await call(role, '/billing/checkout', { plan: key })).status, 403);
      }
      assert.equal(purchases.length, beforePurchases);
    });
  }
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
