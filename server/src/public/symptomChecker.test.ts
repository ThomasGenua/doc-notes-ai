import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';

/**
 * The public, unauthenticated symptom checker.
 *
 * The claim that matters most here is what does NOT reach the gateway: an
 * emergency description must never depend on a model call to be recognised,
 * and a deployment that has not turned on PUBLIC_SYMPTOM_CHECKER_ENABLED,
 * AI_CLINICAL_FUNCTIONS_ENABLED, or acknowledged the data boundary must
 * refuse the request before any bytes leave. The public flag is separate:
 * turning clinical functions on for a signed-in clinician must not publish
 * this route. Every refusal below is checked two ways — the status, and that the
 * stub gateway recorded nothing — the same discipline clinical-boundary.test.ts
 * uses, because a 403 whose request still went out is the worst version of
 * this.
 *
 * No database is touched by this route at all, so this suite does not gate
 * on HAS_DB the way the authenticated AI suites do.
 */
describe('public symptom checker', () => {
  let received: string[] = [];
  let gateway: Server;
  let api: Server;
  let baseUrl = '';
  let config: typeof import('../config.js').config;

  before(async () => {
    gateway = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  tool_calls: [
                    {
                      function: {
                        arguments: JSON.stringify({
                          urgency: 'routine',
                          possibleConditions: [
                            {
                              name: 'Common cold',
                              likelihood: 'high',
                              whyThisMightFit: 'Matches the described symptoms',
                              whatToWatchFor: 'A fever above 39C',
                            },
                          ],
                          recommendedSpecialty: 'family doctor',
                          adviceText: 'Rest and fluids.',
                          redFlags: [],
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
        );
      });
    });
    await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r));
    const port = (gateway.address() as { port: number }).port;

    process.env.AI_GATEWAY_URL = `http://127.0.0.1:${port}/v1/chat/completions`;
    process.env.AI_GATEWAY_API_KEY = 'test-key';
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    // config.ts refuses to load without these, and this route uses neither. In
    // the no-database CI job they are unset, and the import below threw.
    process.env.DATABASE_URL ??= 'postgres://unused@127.0.0.1:1/unused';
    process.env.JWT_SIGNING_KEY ??= 'symptom-checker-test-key-not-a-real-secret';

    const { buildApp } = await import('../app.js');
    ({ config } = await import('../config.js'));
    config.AI_CLINICAL_FUNCTIONS_ENABLED = true;
    config.PUBLIC_SYMPTOM_CHECKER_ENABLED = true;
    // High enough that the other cases in this file, which share one server
    // and one IP, never trip the limiter meant for the isolated case below.
    config.SYMPTOM_CHECKER_REQUESTS_PER_MINUTE = 10_000;

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  // `new Promise((r) => api?.close(() => r()))` never settles when setup failed
  // before `api` was assigned, and a hook that never settles hangs the job.
  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    if (gateway) await new Promise<void>((r) => gateway.close(() => r()));
  });

  beforeEach(() => {
    received = [];
  });

  const check = (body: Record<string, unknown>) =>
    fetch(`${baseUrl}/public/symptom-checker`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('needs no bearer token — this is the one unauthenticated AI call in the app', async () => {
    const res = await check({ symptoms: 'a mild sore throat for two days', language: 'en' });
    assert.equal(res.status, 200);
  });

  it('short-circuits an emergency description without calling the gateway', async () => {
    const res = await check({ symptoms: 'crushing chest pain and I cannot breathe', language: 'en' });
    assert.equal(res.status, 200);

    const body = (await res.json()) as { emergency: boolean; urgency: string; source: string };
    assert.equal(body.emergency, true);
    assert.equal(body.urgency, 'emergency');
    assert.equal(body.source, 'keyword_safety_check');
    assert.deepEqual(received, [], 'an emergency description reached the gateway anyway');
  });

  it('recognises the same emergency phrases in French', async () => {
    const res = await check({ symptoms: 'douleur thoracique et difficulté à respirer', language: 'fr' });
    const body = (await res.json()) as { emergency: boolean };
    assert.equal(body.emergency, true);
    assert.deepEqual(received, []);
  });

  it('calls the gateway for a non-emergency description and returns its structured result', async () => {
    const res = await check({ symptoms: 'a mild sore throat for two days', language: 'en' });
    assert.equal(res.status, 200);

    const body = (await res.json()) as {
      emergency: boolean;
      urgency: string;
      possibleConditions: Array<{ name: string }>;
      source: string;
    };
    assert.equal(body.emergency, false);
    assert.equal(body.urgency, 'routine');
    assert.equal(body.possibleConditions[0]!.name, 'Common cold');
    assert.equal(body.source, 'ai');
    assert.equal(received.length, 1);

    const sent = JSON.parse(received[0]!) as { messages: Array<{ content: string }> };
    assert.match(sent.messages[1]!.content, /a mild sore throat for two days/);
  });

  it('refuses when the public checker is off, even if clinical functions are on', async () => {
    const prior = config.PUBLIC_SYMPTOM_CHECKER_ENABLED;
    config.PUBLIC_SYMPTOM_CHECKER_ENABLED = false;
    try {
      const res = await check({ symptoms: 'a mild sore throat', language: 'en' });
      assert.equal(res.status, 403);
      assert.deepEqual(received, []);
    } finally {
      config.PUBLIC_SYMPTOM_CHECKER_ENABLED = prior;
    }
  });

  it('refuses when clinical functions are disabled, and nothing reaches the gateway', async () => {
    const prior = config.AI_CLINICAL_FUNCTIONS_ENABLED;
    config.AI_CLINICAL_FUNCTIONS_ENABLED = false;
    try {
      const res = await check({ symptoms: 'a mild sore throat', language: 'en' });
      assert.equal(res.status, 403);
      assert.deepEqual(received, []);
    } finally {
      config.AI_CLINICAL_FUNCTIONS_ENABLED = prior;
    }
  });

  it('refuses in production without an acknowledged data boundary', async () => {
    const priorEnv = config.NODE_ENV;
    const priorAck = config.AI_DATA_BOUNDARY_ACKNOWLEDGED;
    config.NODE_ENV = 'production';
    config.AI_DATA_BOUNDARY_ACKNOWLEDGED = false;
    try {
      const res = await check({ symptoms: 'a mild sore throat', language: 'en' });
      assert.equal(res.status, 503);
      assert.deepEqual(received, []);
    } finally {
      config.NODE_ENV = priorEnv;
      config.AI_DATA_BOUNDARY_ACKNOWLEDGED = priorAck;
    }
  });

  it('refuses a description that is too short to say anything about', async () => {
    const res = await check({ symptoms: 'hi', language: 'en' });
    assert.equal(res.status, 400);
    assert.deepEqual(received, []);
  });

  it('refuses a description over the length cap', async () => {
    const res = await check({ symptoms: 'x'.repeat(2001), language: 'en' });
    assert.equal(res.status, 400);
    assert.deepEqual(received, []);
  });

  it('rate limits after five requests a minute', async () => {
    // The shared `check()` helper hits the same route the earlier tests in
    // this file already used, and express-rate-limit's counter is keyed by
    // IP for the lifetime of the process — reusing baseUrl here would count
    // against a budget those tests already spent. A fresh buildApp() gets a
    // fresh limiter, the same way delete-reauth.test.ts isolates its own
    // rate-limit case from the rest of its suite.
    const priorLimit = config.SYMPTOM_CHECKER_REQUESTS_PER_MINUTE;
    config.SYMPTOM_CHECKER_REQUESTS_PER_MINUTE = 5;
    const isolated = createServer(await (await import('../app.js')).buildApp());
    await new Promise<void>((r) => isolated.listen(0, '127.0.0.1', r));
    const isolatedUrl = `http://127.0.0.1:${(isolated.address() as { port: number }).port}`;

    try {
      const attempt = () =>
        fetch(`${isolatedUrl}/public/symptom-checker`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symptoms: 'a mild sore throat for two days', language: 'en' }),
        });

      for (let i = 0; i < 5; i++) {
        assert.equal((await attempt()).status, 200, `request ${i} should not yet be limited`);
      }
      const sixth = await attempt();
      assert.equal(sixth.status, 429);
    } finally {
      config.SYMPTOM_CHECKER_REQUESTS_PER_MINUTE = priorLimit;
      await new Promise<void>((r) => isolated.close(() => r()));
    }
  });
});
