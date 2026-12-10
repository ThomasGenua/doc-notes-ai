import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import express from 'express';

Object.assign(process.env, {
  DATABASE_URL: 'postgres://unused@127.0.0.1:1/unused',
  DATABASE_ADMIN_URL: 'postgres://unused@127.0.0.1:1/unused',
  JWT_SIGNING_KEY: 'synthetic-image-test-signing-key-32-bytes',
  AI_GATEWAY_URL: 'https://note-gateway.invalid/v1/chat/completions',
  AI_GATEWAY_API_KEY: 'synthetic', OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '',
  AI_GATEWAY_RESIDES_IN_CANADA: 'false', OPENAI_FAST_MODEL: 'synthetic-vision-model',
});
const { pool, adminPool } = await import('../db.js');
const { issueAccessToken } = await import('../auth/tokens.js');
const { aiRoutes } = await import('./routes.js');
const { TYPED_NOTE_FUNCTIONS } = await import('./registry.js');

const doctor = randomUUID(), staff = randomUUID(), patientId = randomUUID();
const read = 'note-from-image', structure = 'regenerate-soap-from-transcript';
const source = 'Synthetic written source [illegible] and [?QHS]';
const draft = 'Subjective\n' + source;
function page(bytes = 18, fill = 42) {
  const data = Buffer.alloc(bytes, fill);
  data.set([0xff, 0xd8, 0xff]);
  return { mimeType: 'image/jpeg', data: data.toString('base64') };
}
const pages = [page(), page(24, 84)];
const input = { pages, patientId, aiConsent: true };
const reviewed = { note: source, patientId, source: 'image/upload', aiConsent: true };
const send = globalThis.fetch;
const logs: unknown[][] = [];
const events: string[] = [];
const disclosures: unknown[][] = [];
let lastRequest: { model: string; messages: { content: unknown }[] };
let respond: () => Response;
let consent = 'granted', status = 'active', failAudit = false;
let server: Server, origin: string, doctorToken: string, staffToken: string;

async function query(sql: string, args: unknown[] = []) {
  let rows: object[] = [];
  const role = args[0] === staff ? 'admin_staff' : 'doctor';
  if (sql.includes('SELECT is_active,platform_role')) rows = [{ is_active: true, platform_role: role }];
  if (sql.includes('SELECT u.platform_role, s.status')) rows = [{ platform_role: role, status, plan_key: role === 'doctor' ? 'pro_monthly' : 'admin_monthly' }];
  if (sql.includes('FROM public.patients WHERE') && args[0] === patientId) rows = [{}];
  if (sql.includes('FROM public.patient_ai_consent_events')) rows = [{ action: consent, consent_kind: 'cross-border' }];
  if (sql.includes('public.log_phi_disclosure')) {
    if (failAudit) throw new Error(source + patientId);
    disclosures.push(args);
    events.push('disclosure');
  }
  return { rows, rowCount: rows.length };
}

function call(name: string, body: unknown, token: string | null = doctorToken) {
  return send(origin + '/ai/' + name, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(body),
  });
}
function completion(content: string, finish_reason = 'stop') {
  return Response.json({ choices: [{ message: { content }, finish_reason }] });
}

describe('written note image routes', () => {
  before(async () => {
    doctorToken = await issueAccessToken({ userId: doctor, email: 'doctor@example.test' });
    staffToken = await issueAccessToken({ userId: staff, email: 'staff@example.test' });
    for (const db of new Set([pool, adminPool])) {
      mock.method(db, 'query', query);
      mock.method(db, 'connect', async () => ({ query, release() {} }));
    }
    mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      assert.equal(url, process.env.AI_GATEWAY_URL);
      events.push('provider');
      lastRequest = JSON.parse(String(init.body));
      return respond();
    });
    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use((req, _res, next) => { Object.assign(req, { log: { error: (...args: unknown[]) => logs.push(args) } }); next(); });
    aiRoutes(app);
    server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  });
  beforeEach(() => {
    logs.length = events.length = disclosures.length = 0;
    process.env.AI_GATEWAY_API_KEY = 'synthetic';
    process.env.ANTHROPIC_API_KEY = '';
    consent = 'granted'; status = 'active'; failAudit = false;
    respond = () => completion(source);
  });
  after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll();
    await Promise.all([...new Set([pool, adminPool])].map(db => db.end()));
  });

  it('audits before Read, sends ordered vision blocks to the configured model and asks for verbatim text', async () => {
    const response = await call(read, input);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { content: source });
    assert.deepEqual(events, ['disclosure', 'provider']);
    assert.equal(disclosures[0]![1], patientId);
    assert.equal(JSON.parse(String(disclosures[0]![3])).attachment_count, 2);
    assert.equal(lastRequest.model, 'synthetic-vision-model');
    assert.deepEqual(lastRequest.messages[1]?.content, [
      { type: 'text', text: 'Transcribe these written pages in order.' },
      ...pages.map(p => ({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + p.data } })),
    ]);
    for (const rule of ['verbatim', 'page order', 'original language', 'abbreviations', '[illegible]', '[?word]', 'Never guess']) {
      assert.ok(String(lastRequest.messages[0]?.content).includes(rule), rule);
    }
    assert.ok(!JSON.stringify(lastRequest).includes(patientId));
    assert.deepEqual(logs, []);
  });

  it('rejects invalid counts, individual and combined sizes, MIME, signatures and extra fields before disclosure', async () => {
    const mib = 1024 * 1024;
    for (const bad of [
      { pages: [] }, { pages: Array(6).fill(pages[0]) },
      { pages: [page(2 * mib + 1)] }, { pages: Array(4).fill(page(1.5 * mib + 1)) },
      { pages: [{ ...pages[0], mimeType: 'image/png' }] },
      { pages: [{ mimeType: 'image/jpeg', data: Buffer.from('%PDF-stub').toString('base64') }] },
      { pages: [{ mimeType: 'image/jpeg', data: '/9j/@@==' }] },
      { pages: [{ ...pages[0], filename: 'unnecessary' }] }, { patientId: 'bad-id' },
      { messages: [] }, { attachments: [] },
    ]) assert.equal((await call(read, { ...input, ...bad })).status, 400);
    assert.deepEqual(events, []);
    assert.equal((await call(read, { ...input, pages: Array(5).fill(page()) })).status, 200);
  });

  it('enforces authentication, subscriptions, patient ownership and both consent checks on both steps', async () => {
    for (const [name, body] of [[read, input], [structure, reviewed]] as const) {
      assert.equal((await call(name, body, null)).status, 401);
      status = 'canceled';
      assert.equal((await call(name, body)).status, 402);
      assert.equal((await call(name, body, staffToken)).status, 402);
      status = 'trialing';
      for (const token of [doctorToken, staffToken]) {
        assert.equal((await call(name, { ...body, aiConsent: false }, token)).status, 403);
        assert.equal((await call(name, { ...body, patientId: randomUUID() }, token)).status, 403);
      }
      consent = 'withdrawn';
      assert.equal((await call(name, body)).status, 403);
      consent = 'granted';
    }
    assert.deepEqual(events, []);
    assert.equal((await call(read, input, staffToken)).status, 200);
    assert.equal((await call('voice-to-note', input, staffToken)).status, 403);
  });

  it('uses the exact typed-note model, prompt and text for both roles, without sending the pages again', async () => {
    respond = () => completion(draft);
    const typed = TYPED_NOTE_FUNCTIONS[structure]!;
    for (const token of [doctorToken, staffToken]) {
      const response = await call(structure, reviewed, token);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { content: draft });
      assert.equal(lastRequest.model, typed.model);
      assert.deepEqual(lastRequest.messages, [
        { role: 'system', content: typed.systemPrompt }, { role: 'user', content: typed.buildUserMessage(reviewed) },
      ]);
    }
    assert.deepEqual(events, ['disclosure', 'provider', 'disclosure', 'provider']);
  });

  it('returns 503 for both steps without a note gateway, including an assistant-only deployment', async () => {
    delete process.env.AI_GATEWAY_API_KEY;
    for (const assistant of ['', 'assistant-only']) {
      process.env.ANTHROPIC_API_KEY = assistant;
      for (const [name, body] of [[read, input], [structure, reviewed]] as const) {
        const response = await call(name, body);
        assert.equal(response.status, 503);
        assert.deepEqual(await response.json(), { error: 'AI service is not configured' });
      }
    }
    assert.deepEqual(events, []);
  });

  it('refuses blank or truncated output and lost or merged uncertainty markers', async () => {
    respond = () => completion(' ');
    assert.equal((await call(read, input)).status, 502);
    respond = () => completion(source, 'length');
    assert.equal((await call(read, input)).status, 502);
    respond = () => completion('[illegible]');
    assert.equal((await call(structure, reviewed)).status, 502);
    respond = () => completion(source);
    assert.equal((await call(structure, { ...reviewed, note: source + ' [illegible]' })).status, 502);
  });

  it('keeps images, text and identifiers out of failure logs and refuses disclosure audit failures', async () => {
    const secret = [source, draft, patientId, doctor, pages[0]!.data].join(' ');
    failAudit = true;
    assert.equal((await call(read, input)).status, 500);
    assert.deepEqual(events, []);
    failAudit = false;
    respond = () => Response.json({ error: { message: secret, type: secret } }, { status: 400 });
    assert.equal((await call(read, input)).status, 502);
    respond = () => { throw new Error(secret); };
    assert.equal((await call(structure, reviewed)).status, 502);
    assert.ok(logs.length >= 3);
    for (const value of [source, draft, patientId, doctor, pages[0]!.data]) assert.ok(!JSON.stringify(logs).includes(value));
  });
});
