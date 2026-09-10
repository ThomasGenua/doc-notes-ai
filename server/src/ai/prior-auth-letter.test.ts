import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * The real route, end to end, for the fix in this file's sibling PR.
 *
 * The bug had three parts, and each is worth its own assertion rather than
 * one "it works now": the function must not require
 * AI_CLINICAL_FUNCTIONS_ENABLED (it drafts documentation, not decision
 * support), it must return the plain `{ content }` shape a non-streaming
 * caller can read synchronously, and it must accept the request shape
 * PriorAuthView.tsx actually sends.
 *
 * Requires a database only because authenticate() and the disclosure audit
 * need one — the function itself never queries a patient or a chart.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('the prior-auth letter function, end to end', { skip: !HAS_DB }, () => {
  const received: string[] = [];
  let gateway: Server;
  let api: Server;
  let baseUrl = '';
  let token = '';
  let db: typeof import('../db.js');

  before(async () => {
    gateway = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: 'Dear Sir or Madam, this letter establishes...' } }],
          }),
        );
      });
    });
    await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r));
    const port = (gateway.address() as { port: number }).port;

    process.env.AI_GATEWAY_URL = `http://127.0.0.1:${port}/v1/chat/completions`;
    process.env.AI_GATEWAY_API_KEY = 'test-key';
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');

    const userId = randomUUID();
    const email = `prior-auth-${userId}@test.local`;
    await db.withoutActor((tx) =>
      tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [
        userId,
        email,
      ]),
    );
    const { issueAccessToken } = await import('../auth/tokens.js');
    token = await issueAccessToken({ userId, email });

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    await new Promise<void>((r) => api?.close(() => r()));
    await new Promise<void>((r) => gateway?.close(() => r()));
  });

  const call = (body: Record<string, unknown>) =>
    fetch(`${baseUrl}/ai/prior-auth-letter`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('drafts a letter without AI_CLINICAL_FUNCTIONS_ENABLED — the reason it stayed broken', async () => {
    // Deliberately not set anywhere in this file. medical-chat would 403
    // here; this function must not.
    const res = await call({
      patientName: 'J. Doe',
      medicationName: 'Ozempic',
      diagnosisCode: 'E11.9',
      diagnosisDescription: 'Type 2 diabetes mellitus',
      justification: 'Failed metformin over 6 months.',
    });

    assert.equal(res.status, 200);
    const body = (await res.json()) as { content?: string };
    assert.match(body.content ?? '', /this letter establishes/);
  });

  it('sends exactly the fields the request form provides, assembled into one message', async () => {
    received.length = 0;
    await call({ medicationName: 'Ozempic', diagnosisCode: 'E11.9', insuranceName: 'Blue Cross' });

    assert.equal(received.length, 1);
    const sent = JSON.parse(received[0]!) as { messages: Array<{ content: string }>; stream?: boolean };
    assert.equal(sent.stream, undefined, 'this function must not stream — the client reads it synchronously');
    assert.match(sent.messages[1]!.content, /Ozempic/);
    assert.match(sent.messages[1]!.content, /Blue Cross/);
  });

  it('refuses with no medication, and nothing reaches the gateway', async () => {
    received.length = 0;
    const res = await call({ diagnosisDescription: 'Type 2 diabetes' });
    assert.equal(res.status, 400);
    assert.deepEqual(received, []);
  });

  it('refuses a session with no bearer token', async () => {
    const res = await fetch(`${baseUrl}/ai/prior-auth-letter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ medicationName: 'Ozempic', diagnosisCode: 'E11.9' }),
    });
    assert.equal(res.status, 401);
  });
});
