import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * The real route, end to end, for prior-auth-letter.
 *
 * The client used to call `medical-chat` with a `message` string this
 * function never read, so the request always assembled an empty prompt and
 * got a 400 — compounded by medical-chat being `clinical: true` (403 without
 * AI_CLINICAL_FUNCTIONS_ENABLED) and `stream: true` (server-sent events, not
 * the JSON `{ content }` the client parsed). That was fixed directly on the
 * registry entry this file covers; this suite is the coverage it shipped
 * without.
 *
 * Unlike a first read of the feature might suggest, this is not exempt from
 * the encounter-consent gate: it carries `requiresEncounterConsent: true`, so
 * every call needs a patient named, that patient's consent on file, and the
 * request's own `aiConsent: true` flag — the same three-part check
 * request-body-gates.test.ts exercises for diarize-transcript. It is
 * deliberately not `clinical: true` (drafting a letter from given facts is
 * documentation, not decision support) and not `stream: true` (the client
 * reads `{ content }` synchronously).
 *
 * Requires a database, gated like the other AI route suites.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('the prior-auth letter function, end to end', { skip: !HAS_DB }, () => {
  let received: string[] = [];
  let gateway: Server;
  let api: Server;
  let baseUrl = '';
  let token = '';
  let physicianId = '';
  let patientId = '';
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

    physicianId = randomUUID();
    patientId = randomUUID();
    const email = `prior-auth-${physicianId}@test.local`;
    await db.withoutActor(async (tx) => {
      await tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [
        physicianId,
        email,
      ]);
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Prior', 'Auth')`,
        [patientId, physicianId],
      );
    });
    const { issueAccessToken } = await import('../auth/tokens.js');
    token = await issueAccessToken({ userId: physicianId, email });

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    if (gateway) await new Promise<void>((r) => gateway.close(() => r()));
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.patient_ai_consent_events WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.patients WHERE id = $1`, [patientId]);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  beforeEach(() => {
    received = [];
  });

  const call = (body: Record<string, unknown>) =>
    fetch(`${baseUrl}/ai/prior-auth-letter`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  /** Records a grant for the current processing boundary, through the real route. */
  async function grantConsent(): Promise<void> {
    const boundary = (await (
      await fetch(`${baseUrl}/ai/boundary`, { headers: { Authorization: `Bearer ${token}` } })
    ).json()) as { consentKind: string; consentNoticeVersion: string };

    const res = await fetch(`${baseUrl}/patients/${patientId}/ai-consent`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'granted',
        expectedKind: boundary.consentKind,
        expectedNoticeVersion: boundary.consentNoticeVersion,
      }),
    });
    assert.equal(res.status, 201);
  }

  const fullRequest = {
    patientId: '',
    aiConsent: true,
    patientName: 'J. Doe',
    medicationName: 'Ozempic',
    diagnosisCode: 'E11.9',
    diagnosisDescription: 'Type 2 diabetes mellitus',
    insuranceName: 'Blue Cross',
    policyNumber: 'BC-123',
    justification: 'Failed metformin over 6 months.',
  };

  it('refuses a patient with no recorded consent, before drafting anything', async () => {
    const res = await call({ ...fullRequest, patientId });
    assert.equal(res.status, 403);
    assert.deepEqual(received, [], 'a refused request still reached the gateway');
  });

  it('refuses to draft with no patient named at all', async () => {
    const { patientId: _drop, ...noPatient } = fullRequest;
    const res = await call(noPatient);
    assert.equal(res.status, 403);
    assert.match(((await res.json()) as { error: string }).error, /identify the patient/);
    assert.deepEqual(received, []);
  });

  it('drafts a letter once the named patient has consented — the reason it stayed broken', async () => {
    await grantConsent();

    // Not set anywhere in this file. medical-chat, the function this used to
    // call by mistake, would 403 here; this one must not.
    const res = await call({ ...fullRequest, patientId });

    assert.equal(res.status, 200);
    const body = (await res.json()) as { content?: string };
    assert.match(body.content ?? '', /this letter establishes/);
  });

  it('sends exactly the fields the request form provides, and does not stream', async () => {
    await grantConsent();
    await call({ ...fullRequest, patientId, insuranceName: 'Sun Life' });

    assert.equal(received.length, 1);
    const sent = JSON.parse(received[0]!) as { messages: Array<{ content: string }>; stream?: boolean };
    assert.equal(sent.stream, undefined, 'this function must not stream — the client reads it synchronously');
    assert.match(sent.messages[1]!.content, /Ozempic/);
    assert.match(sent.messages[1]!.content, /Sun Life/);
  });

  it('refuses with no medication, once past the consent gate, and nothing reaches the gateway', async () => {
    await grantConsent();
    const { medicationName: _drop, ...noMedication } = fullRequest;
    const res = await call({ ...noMedication, patientId });
    assert.equal(res.status, 400);
    assert.deepEqual(received, []);
  });

  it('refuses a session with no bearer token', async () => {
    const res = await fetch(`${baseUrl}/ai/prior-auth-letter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...fullRequest, patientId }),
    });
    assert.equal(res.status, 401);
  });
});
