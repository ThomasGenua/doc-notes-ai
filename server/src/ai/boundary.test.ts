import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Whether the database-backed route suite can run. Captured before the
 * placeholders below are filled in, so a machine with no database skips it
 * rather than failing on a URL that points nowhere.
 */
const HAS_LIVE_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

process.env.DATABASE_URL ??= 'postgres://gptdoc_api@localhost:5432/gptdoc';
process.env.JWT_SIGNING_KEY ??= 'test-signing-key-that-is-long-enough';

/**
 * Residency and consent copy, without a database.
 *
 * The production 503 is covered against a live gateway in
 * clinical-boundary.test.ts. This file holds the cheaper claim: the default
 * Lovable host cannot be declared Canadian, and a request without aiConsent
 * is refused before anyone talks to Postgres.
 */

describe('gateway residency', () => {
  it('fails closed in production and reports the real default host', async () => {
    const { config } = await import('../config.js');
    const { dataBoundaryRefusal, boundaryPublicState } = await import('./boundary.js');
    const prior = { env: config.NODE_ENV, acknowledged: config.AI_DATA_BOUNDARY_ACKNOWLEDGED, url: process.env.AI_GATEWAY_URL };
    try {
      config.NODE_ENV = 'production'; config.AI_DATA_BOUNDARY_ACKNOWLEDGED = false;
      delete process.env.AI_GATEWAY_URL;
      assert.match(dataBoundaryRefusal() ?? '', /not been acknowledged/);
      assert.equal(boundaryPublicState().acknowledged, false);
      assert.equal(boundaryPublicState().gatewayHost, 'api.deepseek.com');
      config.AI_DATA_BOUNDARY_ACKNOWLEDGED = true;
      assert.match(dataBoundaryRefusal() ?? '', /explicitly configured HTTPS/);
      for (const url of ['http://localhost:8080', 'https://user:password@example.ca', 'https://example.ca?token=secret']) {
        process.env.AI_GATEWAY_URL = url; assert.notEqual(dataBoundaryRefusal(), null);
      }
      process.env.AI_GATEWAY_URL = 'https://approved-inference.example.ca/v1/chat/completions';
      assert.equal(dataBoundaryRefusal(), null);
    } finally {
      config.NODE_ENV = prior.env; config.AI_DATA_BOUNDARY_ACKNOWLEDGED = prior.acknowledged;
      if (prior.url === undefined) delete process.env.AI_GATEWAY_URL; else process.env.AI_GATEWAY_URL = prior.url;
    }
  });
  it('refuses to treat the default Lovable host as Canadian', async () => {
    const priorUrl = process.env.AI_GATEWAY_URL;
    const priorFlag = process.env.AI_GATEWAY_RESIDES_IN_CANADA;
    process.env.AI_GATEWAY_URL = 'https://ai.gateway.lovable.dev/v1/chat/completions';
    process.env.AI_GATEWAY_RESIDES_IN_CANADA = 'true';
    // config is imported once; flip the parsed field the way the boundary
    // suite does, after importing.
    const { config } = await import('../config.js');
    const { gatewayResidesInCanada, gatewayHost, boundaryPublicState } = await import('./boundary.js');
    const prior = config.AI_GATEWAY_RESIDES_IN_CANADA;
    config.AI_GATEWAY_RESIDES_IN_CANADA = true;
    try {
      assert.equal(gatewayHost(), 'ai.gateway.lovable.dev');
      assert.equal(gatewayResidesInCanada(), false);
      assert.equal(boundaryPublicState().defaultGateway, true);
      assert.equal(boundaryPublicState().residesInCanada, false);
      assert.equal(boundaryPublicState().consentKind, 'cross-border');
      assert.match(boundaryPublicState().consentNotice, /outside Canada/);
      assert.equal(boundaryPublicState().consentNoticeVersion, '2026-09-28');
    } finally {
      config.AI_GATEWAY_RESIDES_IN_CANADA = prior;
      if (priorUrl === undefined) delete process.env.AI_GATEWAY_URL;
      else process.env.AI_GATEWAY_URL = priorUrl;
      if (priorFlag === undefined) delete process.env.AI_GATEWAY_RESIDES_IN_CANADA;
      else process.env.AI_GATEWAY_RESIDES_IN_CANADA = priorFlag;
    }
  });

  it('honours the flag for a host that is not the default gateway', async () => {
    const priorUrl = process.env.AI_GATEWAY_URL;
    process.env.AI_GATEWAY_URL = 'https://ai.example.ca/v1/chat/completions';
    const { config } = await import('../config.js');
    const { gatewayResidesInCanada } = await import('./boundary.js');
    const prior = config.AI_GATEWAY_RESIDES_IN_CANADA;
    config.AI_GATEWAY_RESIDES_IN_CANADA = true;
    try {
      assert.equal(gatewayResidesInCanada(), true);
      config.AI_GATEWAY_RESIDES_IN_CANADA = false;
      assert.equal(gatewayResidesInCanada(), false);
    } finally {
      config.AI_GATEWAY_RESIDES_IN_CANADA = prior;
      if (priorUrl === undefined) delete process.env.AI_GATEWAY_URL;
      else process.env.AI_GATEWAY_URL = priorUrl;
    }
  });

  it('refuses to treat DeepSeek as Canadian, by default or by name', async () => {
    const { config } = await import('../config.js');
    const { boundaryPublicState } = await import('./boundary.js');
    const prior = { flag: config.AI_GATEWAY_RESIDES_IN_CANADA, url: process.env.AI_GATEWAY_URL };
    config.AI_GATEWAY_RESIDES_IN_CANADA = true;
    try {
      for (const url of [undefined, 'https://api.deepseek.com/chat/completions']) {
        if (url === undefined) delete process.env.AI_GATEWAY_URL;
        else process.env.AI_GATEWAY_URL = url;
        const state = boundaryPublicState();
        assert.equal(state.gatewayHost, 'api.deepseek.com');
        assert.equal(state.defaultGateway, true);
        assert.equal(state.residesInCanada, false);
        assert.equal(state.consentKind, 'cross-border');
      }
    } finally {
      config.AI_GATEWAY_RESIDES_IN_CANADA = prior.flag;
      if (prior.url === undefined) delete process.env.AI_GATEWAY_URL;
      else process.env.AI_GATEWAY_URL = prior.url;
    }
  });
});

describe('DeepSeek direct path boundary', () => {
  const KEYS = ['AI_GATEWAY_URL', 'DEEPSEEK_API_KEY', 'DEEPSEEK_API_URL', 'DEEPSEEK_ASR_URL'] as const;

  async function withEnv(
    env: Partial<Record<(typeof KEYS)[number], string>>,
    run: (mods: { config: typeof import('../config.js').config; boundary: typeof import('./boundary.js') }) => Promise<void> | void,
  ) {
    const saved: Record<string, string | undefined> = {};
    for (const key of KEYS) saved[key] = process.env[key];
    for (const key of KEYS) {
      const value = env[key];
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    const { config } = await import('../config.js');
    const boundary = await import('./boundary.js');
    const prior = {
      env: config.NODE_ENV,
      acknowledged: config.AI_DATA_BOUNDARY_ACKNOWLEDGED,
      inCanada: config.AI_GATEWAY_RESIDES_IN_CANADA,
    };
    try {
      await run({ config, boundary });
    } finally {
      config.NODE_ENV = prior.env;
      config.AI_DATA_BOUNDARY_ACKNOWLEDGED = prior.acknowledged;
      config.AI_GATEWAY_RESIDES_IN_CANADA = prior.inCanada;
      for (const key of KEYS) {
        const value = saved[key];
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  }

  it('names api.deepseek.com as the chat host when DeepSeek is the chat provider', async () => {
    await withEnv({ DEEPSEEK_API_KEY: 'test-deepseek-key' }, ({ config, boundary }) => {
      config.NODE_ENV = 'production';
      config.AI_DATA_BOUNDARY_ACKNOWLEDGED = false;
      assert.match(boundary.dataBoundaryRefusal() ?? '', /not been acknowledged/);
      assert.equal(boundary.gatewayHost(), 'api.deepseek.com');
      assert.equal(boundary.boundaryPublicState().gatewayHost, 'api.deepseek.com');
      // PR #432 makes DeepSeek the default text provider, so it is reported as
      // the default (non-Canadian) gateway even when its key is set directly.
      assert.equal(boundary.boundaryPublicState().defaultGateway, true);
      config.AI_DATA_BOUNDARY_ACKNOWLEDGED = true;
      assert.equal(boundary.dataBoundaryRefusal(), null);
      config.AI_GATEWAY_RESIDES_IN_CANADA = true;
      assert.equal(boundary.gatewayResidesInCanada(), false, 'DeepSeek is never in Canada');
      assert.equal(boundary.boundaryPublicState().consentKind, 'cross-border');
    });
  });

  it('validates an explicit DEEPSEEK_API_URL override in production', async () => {
    await withEnv(
      { DEEPSEEK_API_KEY: 'test-deepseek-key', DEEPSEEK_API_URL: 'https://proxy.example.ca/v1/chat/completions' },
      ({ config, boundary }) => {
        config.NODE_ENV = 'production';
        config.AI_DATA_BOUNDARY_ACKNOWLEDGED = true;
        assert.equal(boundary.gatewayHost(), 'proxy.example.ca');
        assert.equal(boundary.dataBoundaryRefusal(), null);
      },
    );
    for (const url of [
      'http://proxy.example.ca/v1/chat/completions',
      'https://user:pw@proxy.example.ca/v1/chat/completions',
      'https://proxy.example.ca/v1/chat/completions?token=secret',
    ]) {
      await withEnv({ DEEPSEEK_API_KEY: 'test-deepseek-key', DEEPSEEK_API_URL: url }, ({ config, boundary }) => {
        config.NODE_ENV = 'production';
        config.AI_DATA_BOUNDARY_ACKNOWLEDGED = true;
        const refusal = boundary.dataBoundaryRefusal();
        assert.notEqual(refusal, null, url);
        assert.ok(!(refusal ?? '').includes('pw'), 'no credential echo');
        assert.ok(!(refusal ?? '').includes('secret'), 'no query echo');
      });
    }
  });

  it('keeps an explicit AI_GATEWAY_URL ahead of the DeepSeek key', async () => {
    await withEnv(
      { AI_GATEWAY_URL: 'https://gateway.example.ca/v1/chat/completions', DEEPSEEK_API_KEY: 'test-deepseek-key' },
      ({ boundary }) => {
        assert.equal(boundary.gatewayHost(), 'gateway.example.ca');
      },
    );
  });
});

describe('encounter-consent request flag', () => {
  it('refuses a scribe function without aiConsent, and ignores the flag on others', async () => {
    const { requestConsentRefusal } = await import('./consent.js');
    assert.match(requestConsentRefusal({}, true) ?? '', /aiConsent/);
    assert.equal(requestConsentRefusal({ aiConsent: true }, true), null);
    assert.equal(requestConsentRefusal({}, false), null);
  });
});

describe('deepgram ambient-transcription boundary', () => {
  it('refuses in production until acknowledged with an explicit credential-free HTTPS endpoint', async () => {
    const { config } = await import('../config.js');
    const { deepgramBoundaryRefusal } = await import('./boundary.js');
    const prior = {
      env: config.NODE_ENV,
      acknowledged: config.AI_DATA_BOUNDARY_ACKNOWLEDGED,
      url: process.env.DEEPGRAM_API_URL,
    };
    try {
      config.NODE_ENV = 'production';
      config.AI_DATA_BOUNDARY_ACKNOWLEDGED = false;
      process.env.DEEPGRAM_API_URL = 'https://deepgram.example.ca/v1/listen';
      assert.match(deepgramBoundaryRefusal() ?? '', /not been acknowledged/);

      config.AI_DATA_BOUNDARY_ACKNOWLEDGED = true;
      delete process.env.DEEPGRAM_API_URL;
      assert.match(deepgramBoundaryRefusal() ?? '', /DEEPGRAM_API_URL/);

      const unsafe = [
        'http://deepgram.example.ca/v1/listen',
        'https://user:pw@deepgram.example.ca/v1/listen',
        'https://deepgram.example.ca/v1/listen?t=1',
        'https://deepgram.example.ca/v1/listen#x',
      ];
      for (const url of unsafe) {
        process.env.DEEPGRAM_API_URL = url;
        const refusal = deepgramBoundaryRefusal();
        assert.notEqual(refusal, null, url);
        // The refusal names what is wrong, never the URL itself: its query
        // string or embedded credential may be the secret.
        assert.ok(!(refusal ?? '').includes('user:pw'), 'refusal must not echo credentials');
        assert.ok(!(refusal ?? '').includes('t=1'), 'refusal must not echo the query string');
      }

      process.env.DEEPGRAM_API_URL = 'https://deepgram.example.ca/v1/listen';
      assert.equal(deepgramBoundaryRefusal(), null);

      config.NODE_ENV = 'development';
      config.AI_DATA_BOUNDARY_ACKNOWLEDGED = false;
      process.env.DEEPGRAM_API_URL = 'http://insecure.example.ca/v1/listen';
      assert.equal(deepgramBoundaryRefusal(), null);
    } finally {
      config.NODE_ENV = prior.env;
      config.AI_DATA_BOUNDARY_ACKNOWLEDGED = prior.acknowledged;
      if (prior.url === undefined) delete process.env.DEEPGRAM_API_URL;
      else process.env.DEEPGRAM_API_URL = prior.url;
    }
  });
});

describe('clinical functions flag in the public boundary state', () => {
  it('reports whether the clinical-decision functions can run, so the client can hide what would only 403', async () => {
    const { config } = await import('../config.js');
    const { boundaryPublicState } = await import('./boundary.js');
    const prior = config.AI_CLINICAL_FUNCTIONS_ENABLED;
    try {
      config.AI_CLINICAL_FUNCTIONS_ENABLED = false;
      assert.equal(boundaryPublicState().clinicalFunctionsEnabled, false);
      config.AI_CLINICAL_FUNCTIONS_ENABLED = true;
      assert.equal(boundaryPublicState().clinicalFunctionsEnabled, true);
    } finally {
      config.AI_CLINICAL_FUNCTIONS_ENABLED = prior;
    }
  });
});

/**
 * The boundary read must not refuse the consent gate.
 *
 * This is the route-level half of the fix. A local Playwright trace of one
 * visit entry on 2026-11-28 saw 34 calls against the old 30/minute limit; the
 * last four were refused and the consent checkbox stayed disabled. Forty
 * sequential reads from one signed-in clinician is a small multiple of what
 * one visit entry needed before the client cached the answer, and it fails
 * against `limiter(30, 60_000)` while passing against `limiter(120, 60_000)`.
 *
 * Requires the same database the other /ai route suites use.
 */
describe('the boundary read and the consent gate', { skip: !HAS_LIVE_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let token = '';
  let db: typeof import('../db.js');

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    db = await import('../db.js');

    const physicianId = randomUUID();
    const email = `boundary-limit-${physicianId}@test.local`;
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`,
        [physicianId, email],
      );
    });
    token = await issueAccessToken({ userId: physicianId, email });

    api = createServer(buildApp());
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    if (api) await new Promise<void>((resolve) => api.close(() => resolve()));
    // The user row is per-run and harmless to leave; the pools are not, since
    // an open handle keeps the test process alive.
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  it('allows forty sequential reads from one clinician without a 429', async () => {
    const statuses: number[] = [];
    for (let index = 0; index < 40; index += 1) {
      const response = await fetch(`${baseUrl}/ai/boundary`, {
        headers: { authorization: `Bearer ${token}` },
      });
      statuses.push(response.status);
    }
    assert.deepEqual(statuses, Array.from({ length: 40 }, () => 200));
  });
});
