import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import express from 'express';
import { withCodingReference } from './coding-reference.js';
import { providerModel, type Provider } from './providers.js';
import { physicianCode } from '../ohip/catalog.js';

Object.assign(process.env, {
  DATABASE_URL: 'postgres://unused@127.0.0.1:1/unused',
  DATABASE_ADMIN_URL: 'postgres://unused@127.0.0.1:1/unused',
  JWT_SIGNING_KEY: 'synthetic-image-test-signing-key-32-bytes',
  AI_GATEWAY_URL: 'https://note-gateway.invalid/v1/chat/completions',
  ANTHROPIC_API_URL: 'https://anthropic.invalid/v1/messages', ANTHROPIC_FAST_MODEL: 'synthetic-anthropic-vision',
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
const soap = { subjective: source, objective: 'Not documented', assessment: 'Synthetic assessment',
  plan: 'Not documented', ohip_diagnostic_codes: ['002', 'UNKNOWN-SYNTHETIC'] };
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
let lastRequest: { model: string; system?: string; messages: { role: string; content: unknown }[] };
let respond: (provider: Provider) => Response;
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
    events.push('disclosure:' + JSON.parse(String(args[3])).provider);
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
function anthropic(content: string, stop_reason = 'end_turn') {
  return Response.json({ content: [{ type: 'text', text: content }], stop_reason });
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
      const provider = url === process.env.ANTHROPIC_API_URL ? 'anthropic' : 'openai';
      assert.equal(url, provider === 'anthropic' ? process.env.ANTHROPIC_API_URL : process.env.AI_GATEWAY_URL);
      events.push('send:' + provider);
      lastRequest = JSON.parse(String(init.body));
      return respond(provider);
    });
    const app = express();
    app.use(express.json({ limit: '10mb' }));
    const record = (...args: unknown[]) => logs.push(args);
    app.use((req, _res, next) => { Object.assign(req, { log: { error: record, warn: record } }); next(); });
    aiRoutes(app);
    server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  });
  beforeEach(() => {
    logs.length = events.length = disclosures.length = 0;
    process.env.AI_GATEWAY_API_KEY = 'synthetic';
    process.env.ANTHROPIC_API_KEY = '';
    process.env.AI_PROVIDER_ORDER = 'openai,anthropic';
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
    assert.deepEqual(events, ['disclosure:openai', 'send:openai']);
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

  for (const failover of [false, true]) {
    it(failover ? 'discloses each Read attempt before OpenAI 429 then Anthropic' : 'reads ordered native image blocks with Anthropic alone', async () => {
      process.env.AI_GATEWAY_API_KEY = failover ? 'synthetic' : '';
      process.env.ANTHROPIC_API_KEY = 'synthetic';
      respond = provider => provider === 'openai' ? new Response(null, { status: 429 }) : anthropic(source);
      const response = await call(read, input);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { content: source });
      const recipients = failover ? ['openai', 'anthropic'] : ['anthropic'];
      assert.deepEqual(events, recipients.flatMap(p => ['disclosure:' + p, 'send:' + p]));
      assert.deepEqual(disclosures.map(args => JSON.parse(String(args[3]))), recipients.map(provider => ({
        source: 'image/upload', provider, prompt_chars: 'Transcribe these written pages in order.'.length, attachment_count: 2,
      })));
      assert.equal(lastRequest.model, 'synthetic-anthropic-vision');
      assert.match(lastRequest.system!, /verbatim/);
      assert.deepEqual(lastRequest.messages, [{ role: 'user', content: [
        { type: 'text', text: 'Transcribe these written pages in order.' },
        ...pages.map(p => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.data } })),
      ] }]);
      assert.deepEqual(logs, failover ? [[{ from: 'openai', to: 'anthropic', statusClass: '4xx' }, 'ai_provider_failover']] : []);
    });
  }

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

  for (const provider of ['openai', 'anthropic'] as const) {
    it('uses the typed SOAP and verified OHIP contract on ' + provider + ' for both roles, sending only reviewed text', async () => {
      process.env.AI_PROVIDER_ORDER = provider;
      process.env.ANTHROPIC_API_KEY = 'synthetic';
      respond = () => provider === 'openai' ? completion(JSON.stringify(soap)) : anthropic(JSON.stringify(soap));
      const typed = TYPED_NOTE_FUNCTIONS[structure]!;
      const user = { role: 'user', content: typed.buildUserMessage(reviewed) };
      const system = withCodingReference(typed, user.content);
      for (const token of [doctorToken, staffToken]) {
        const response = await call(structure, reviewed, token);
        assert.equal(response.status, 200);
        const { content } = await response.json() as { content: string };
        assert.ok(content.includes(source));
        assert.ok(content.includes('Assessment:\nSynthetic assessment\nSuggested OHIP diagnostic codes (physician to confirm):\n002 — '
          + physicianCode('diagnostic', '002')!.description));
        assert.ok(!content.includes('UNKNOWN-SYNTHETIC'));
        assert.equal(lastRequest.model, providerModel(provider, typed.tier));
        if (provider === 'openai') assert.deepEqual(lastRequest.messages, [{ role: 'system', content: system }, user]);
        else {
          assert.ok(lastRequest.system?.startsWith(system));
          assert.deepEqual(lastRequest.messages, [user]);
        }
      }
      assert.deepEqual(events, Array(2).fill(['disclosure:' + provider, 'send:' + provider]).flat());
      assert.deepEqual(logs, Array(2).fill([{ count: 1 }, 'ai_unknown_ohip_codes_dropped']));
    });
  }

  it('returns 503 for both steps when neither provider is configured', async () => {
    delete process.env.AI_GATEWAY_API_KEY;
    for (const [name, body] of [[read, input], [structure, reviewed]] as const) {
      const response = await call(name, body);
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { error: 'AI service is not configured' });
    }
    assert.deepEqual(events, []);
  });

  it('fails over Structure with just the reviewed text and a separate disclosure for each attempt', async () => {
    process.env.ANTHROPIC_API_KEY = 'synthetic';
    assert.equal((await call(structure, { ...reviewed, pages })).status, 400);
    assert.deepEqual(events, []);
    respond = provider => provider === 'openai' ? new Response(null, { status: 503 }) : anthropic(JSON.stringify(soap));
    const response = await call(structure, reviewed);
    assert.equal(response.status, 200);
    const { content } = await response.json() as { content: string };
    assert.ok(content.includes(source));
    assert.ok(!content.includes('UNKNOWN-SYNTHETIC'));
    assert.deepEqual(lastRequest.messages, [{ role: 'user', content: 'Typed notes:\n' + source }]);
    assert.deepEqual(events, ['disclosure:openai', 'send:openai', 'disclosure:anthropic', 'send:anthropic']);
    assert.deepEqual(disclosures.map(args => JSON.parse(String(args[3])).attachment_count), [0, 0]);
  });

  for (const provider of ['openai', 'anthropic'] as const) {
    it('rejects incomplete or refused Read and Structure responses on ' + provider + ' without failover', async () => {
      process.env.ANTHROPIC_API_KEY = 'synthetic';
      process.env.AI_PROVIDER_ORDER = provider;
      for (const [name, body] of [[read, input], [structure, reviewed]] as const) {
        const valid = name === read ? source : JSON.stringify(soap);
        const responses = provider === 'openai'
          ? [completion(' '), completion(valid, 'length'), completion(valid, 'content_filter'),
            Response.json({ choices: [{ message: { content: valid, refusal: 'refused' } }] })]
          : [anthropic(' '), anthropic(valid, 'max_tokens'), anthropic(valid, 'refusal')];
        responses.push(Response.json({ error: { type: 'refusal' } }, { status: 503 }));
        for (const rejected of responses) {
          events.length = 0;
          respond = () => rejected;
          const response = await call(name, body);
          assert.equal(response.status, 502);
          assert.deepEqual(await response.json(), { error: 'AI did not return a complete result. Please try again.' });
          assert.deepEqual(events, ['disclosure:' + provider, 'send:' + provider]);
        }
      }
    });

    it('rejects marker loss in the final ' + provider + ' draft without failover', async () => {
      process.env.ANTHROPIC_API_KEY = 'synthetic';
      process.env.AI_PROVIDER_ORDER = provider;
      // A second occurrence in an ignored field must not satisfy the check on the visible note.
      const text = JSON.stringify({ ...soap, unused: '[illegible]' });
      respond = () => provider === 'openai' ? completion(text) : anthropic(text);
      const response = await call(structure, { ...reviewed, note: source + ' [illegible]' });
      assert.equal(response.status, 502);
      assert.match((await response.json() as { error: string }).error, /omitted an uncertain reading/);
      assert.deepEqual(events, ['disclosure:' + provider, 'send:' + provider]);
    });
  }

  it('keeps images, text and identifiers out of failure logs and refuses disclosure audit failures', async () => {
    const secret = [source, patientId, doctor, pages[0]!.data].join(' ');
    failAudit = true;
    assert.equal((await call(read, input)).status, 500);
    assert.deepEqual(events, []);
    failAudit = false;
    respond = () => Response.json({ error: { message: secret, type: secret } }, { status: 400 });
    assert.equal((await call(read, input)).status, 502);
    respond = () => { throw new Error(secret); };
    assert.equal((await call(structure, reviewed)).status, 502);
    assert.deepEqual(logs, Array(3).fill(['ai_request_failed']));
  });
});
