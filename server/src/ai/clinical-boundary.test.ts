import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { AI_FUNCTIONS } from './registry.js';

/**
 * The product's declared boundary — "drafts documentation, does not diagnose
 * or recommend treatment" — enforced by the server, not merely displayed by
 * the UI.
 *
 * Before this, the boundary existed only as which screens the pilot gate
 * rendered: POST /ai/differential-diagnosis worked for any signed-in user
 * whatever the sidebar showed, which for a regulator is the difference between
 * workflow software and clinical software that drives diagnosis or treatment.
 * The claim in docs/regulatory/ is only true if this suite passes.
 *
 * What matters here is the same thing the disclosure suite measures: whether
 * BYTES REACH THE GATEWAY. A 403 whose request still went out would be the
 * worst version — refused on paper, transmitted in fact — so every refusal is
 * asserted two ways.
 *
 * Requires a database, gated like disclosure.test.ts.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('clinical function boundary', { skip: !HAS_DB }, () => {
  let received: string[] = [];
  let gateway: Server;
  let api: Server;
  let baseUrl = '';
  let token = '';
  let consentingPatientId = '';
  let pool: typeof import('../db.js').pool;
  let config: typeof import('../config.js').config;

  before(async () => {
    gateway = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
      });
    });
    await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r));
    const gatewayPort = (gateway.address() as { port: number }).port;

    process.env.AI_GATEWAY_URL = `http://127.0.0.1:${gatewayPort}/v1/chat/completions`;
    process.env.AI_GATEWAY_API_KEY = 'test-key';
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    // NOT set: AI_CLINICAL_FUNCTIONS_ENABLED. The default is the boundary,
    // and the default is what ships.

    const { buildApp } = await import('../app.js');
    const db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    ({ config } = await import('../config.js'));
    pool = db.pool;

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    const physicianId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
        [physicianId, `boundary-${physicianId}@test.local`],
      );
    });
    token = await issueAccessToken({ userId: physicianId, email: `boundary-${physicianId}@test.local` });

    // after-visit-summary rewrites the note, so it carries encounter consent:
    // a named patient with a grant on file. That is a different control from
    // the clinical gate these tests are about — the point below is that a
    // documentation function is not refused for being clinical, and it still
    // stands with the consent requirement satisfied.
    consentingPatientId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Boundary', 'Fixture')`,
        [consentingPatientId, physicianId],
      );
      await tx.query(
        `INSERT INTO public.patient_ai_consent_events
           (physician_id, patient_id, recorded_by, action, consent_kind, notice_version, notice_text, gateway_host, boundary_acknowledged)
         VALUES ($1, $2, $1, 'granted', 'cross-border', 'test', 'test notice', '127.0.0.1', true)`,
        [physicianId, consentingPatientId],
      );
    });
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    if (gateway) await new Promise<void>((r) => gateway.close(() => r()));
    await pool?.end();
  });

  function call(name: string, body: Record<string, unknown>) {
    return fetch(`${baseUrl}/ai/${name}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  it('the registry itself draws the line where the product claims it', () => {
    const clinical = Object.entries(AI_FUNCTIONS)
      .filter(([, spec]) => spec.clinical)
      .map(([name]) => name)
      .sort();
    // Named in full so widening the enabled set is a visible diff with this
    // comment attached, not a quiet default. Removing a name here is a
    // regulatory decision; see docs/regulatory/samd-boundary-assessment.md.
    assert.deepEqual(clinical, [
      'clinical-decision-support',
      'differential-diagnosis',
      'drug-interaction',
      'evidence-search',
      'medical-chat',
      'ohip-fee-review',
      'treatment-suggestions',
    ]);
  });

  it('refuses a clinical function, and nothing reaches the gateway', async () => {
    received = [];
    const response = await call('differential-diagnosis', {
      symptoms: 'chest pain radiating to the left arm',
      patientId: null,
    });
    assert.equal(response.status, 403);
    const parsed = (await response.json()) as { error?: string };
    assert.match(parsed.error ?? '', /documentation only/);
    assert.equal(received.length, 0, 'a refused request must not be transmitted');
  });

  it('refuses every marked function, not just the one the last test picked', async () => {
    received = [];
    for (const [name, spec] of Object.entries(AI_FUNCTIONS)) {
      if (!spec.clinical) continue;
      const response = await call(name, { message: 'x', symptoms: 'x', drugs: 'x', query: 'x' });
      assert.equal(response.status, 403, `${name} must be refused`);
    }
    assert.equal(received.length, 0);
  });

  it('refuses a scribe function without encounter consent, and nothing reaches the gateway', async () => {
    received = [];
    const refused = await call('voice-to-note', { transcript: 'patient is well' });
    assert.equal(refused.status, 403);
    assert.match(((await refused.json()) as { error?: string }).error ?? '', /aiConsent/);
    assert.equal(received.length, 0);

    // Supplying the flag gets past the flag, and no further. This second half
    // used to assert a 200 with the gateway reached, on a body naming no
    // patient — which was the hole, written down as an expectation: a
    // transcript went out under a boolean the client set about itself, with
    // the recorded-consent check skipped and the disclosure filed against
    // nobody.
    //
    // Naming a patient and checking their grant needs a chart, and this suite
    // deliberately has none — it is about the clinical boundary. The whole
    // allowed path is exercised in request-body-gates.test.ts, which does.
    received = [];
    const stillRefused = await call('voice-to-note', {
      transcript: 'patient is well',
      aiConsent: true,
    });
    assert.equal(stillRefused.status, 403);
    assert.match(
      ((await stillRefused.json()) as { error?: string }).error ?? '',
      /identify the patient/,
    );
    assert.equal(received.length, 0, 'the transcript reached the gateway anyway');
  });

  it('documentation functions still work — the boundary is a line, not a wall', async () => {
    received = [];
    const response = await call('after-visit-summary', {
      noteText: 'Subjective\nDoing well.\n\nPlan\nContinue current management.',
      patientName: 'Test Patient',
      chiefComplaint: 'Follow-up',
      patientId: consentingPatientId,
      aiConsent: true,
    });
    assert.equal(response.status, 200);
    const parsed = (await response.json()) as { content?: string };
    assert.equal(parsed.content, 'ok');
    assert.equal(received.length, 1, 'a documentation call must reach the gateway');
  });

  it('production refuses every AI call until the data boundary is acknowledged', async () => {
    // The cross-border control (src/ai/boundary.ts). NODE_ENV is flipped on
    // the parsed config rather than the process env because config is read
    // once at import; restored in finally so a failure cannot leave the rest
    // of the suite running "in production".
    received = [];
    const c = config as { NODE_ENV: string; AI_DATA_BOUNDARY_ACKNOWLEDGED: boolean };
    const prior = c.NODE_ENV;
    c.NODE_ENV = 'production';
    try {
      // Even a pure documentation function: the boundary is about where the
      // data goes, not what the function does.
      const refused = await call('after-visit-summary', { noteText: 'Plan\nContinue.', patientId: consentingPatientId, aiConsent: true });
      assert.equal(refused.status, 503);
      const parsed = (await refused.json()) as { error?: string };
      assert.match(parsed.error ?? '', /data-boundary/);
      assert.equal(received.length, 0, 'a refused request must not be transmitted');

      c.AI_DATA_BOUNDARY_ACKNOWLEDGED = true;
      // An acknowledgement does not make an HTTP endpoint safe for production.
      const allowed = await call('after-visit-summary', { noteText: 'Plan\nContinue.', patientId: consentingPatientId, aiConsent: true });
      assert.equal(allowed.status, 503);
      assert.equal(received.length, 0);
    } finally {
      c.NODE_ENV = prior;
      c.AI_DATA_BOUNDARY_ACKNOWLEDGED = false;
    }
  });

  it('the flag opens the gate, deliberately', async () => {
    // config is parsed once at import; flipping the field here stands in for a
    // deployment that sets AI_CLINICAL_FUNCTIONS_ENABLED=true. Restored in
    // finally so a failure cannot leak an opened gate into later tests.
    received = [];
    (config as { AI_CLINICAL_FUNCTIONS_ENABLED: boolean }).AI_CLINICAL_FUNCTIONS_ENABLED = true;
    try {
      const response = await call('differential-diagnosis', {
        symptoms: 'chest pain radiating to the left arm',
        patientId: null,
      });
      assert.equal(response.status, 200);
      assert.equal(received.length, 1);
    } finally {
      (config as { AI_CLINICAL_FUNCTIONS_ENABLED: boolean }).AI_CLINICAL_FUNCTIONS_ENABLED = false;
    }
  });
});
