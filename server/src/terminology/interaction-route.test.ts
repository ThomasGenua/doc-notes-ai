import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import { interactionRoutes } from './interaction-route.js';
import { clearInteractionCache } from './drug-interactions.js';

const realFetch = globalThis.fetch;
const savedKey = process.env.DRUGBANK_API_KEY;
const savedUrl = process.env.DRUGBANK_INTERACTIONS_URL;

// The shipped registration also applies `authenticate` and a per-clinician
// limiter. This guard stands in for them so the HTTP contract can be tested
// without a database; the real middleware is covered by middleware tests.
const requireBearer = (request: Request, response: Response, next: NextFunction): void => {
  if (request.headers.authorization?.startsWith('Bearer ')) {
    next();
    return;
  }
  response.status(401).json({ error: 'Missing bearer token' });
};

describe('POST /terminology/interactions', () => {
  let server: Server;
  let base = '';

  before(async () => {
    const app = express();
    app.use(express.json());
    interactionRoutes(app, [requireBearer]);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    clearInteractionCache();
    if (savedKey === undefined) delete process.env.DRUGBANK_API_KEY;
    else process.env.DRUGBANK_API_KEY = savedKey;
    if (savedUrl === undefined) delete process.env.DRUGBANK_INTERACTIONS_URL;
    else process.env.DRUGBANK_INTERACTIONS_URL = savedUrl;
  });

  const post = (body: unknown, bearer = 'synthetic-token') =>
    fetch(base + '/terminology/interactions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('requires authentication', async () => {
    const response = await fetch(base + '/terminology/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ drugs: [{ name: 'Warfarin' }, { name: 'Amiodarone' }] }),
    });
    assert.equal(response.status, 401);
  });

  it('rejects a body field outside name, din and ingredient with 400', async () => {
    const response = await post({
      drugs: [
        { name: 'Warfarin', patientName: 'Synthetic Person' },
        { name: 'Amiodarone' },
      ],
    });
    assert.equal(response.status, 400);
    const body = (await response.json()) as { error: string };
    assert.match(body.error, /patient|note|date/i);
  });

  it('rejects more than ten medications with 400', async () => {
    const response = await post({
      drugs: Array.from({ length: 11 }, (_, index) => ({ name: `Synthetic ${index}` })),
    });
    assert.equal(response.status, 400);
  });

  it('returns an unconfigured result with one warning and makes no outbound request', async () => {
    delete process.env.DRUGBANK_API_KEY;
    delete process.env.DRUGBANK_INTERACTIONS_URL;
    let calls = 0;
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      // The test's own HTTP call must reach the server; only the server's
      // outbound provider call is counted and stubbed.
      if (String(input).startsWith(base)) return realFetch(input, init);
      calls += 1;
      return Response.json({});
    }) as typeof fetch;

    const response = await post({
      drugs: [
        { name: 'Warfarin', din: '00000001' },
        { name: 'Amiodarone', din: '00000002' },
      ],
    });
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      source: string;
      pairs: unknown[];
      warnings: string[];
    };
    assert.equal(body.source, 'unconfigured');
    assert.deepEqual(body.pairs, []);
    assert.equal(body.warnings.length, 1);
    assert.match(body.warnings[0] ?? '', /not licensed/i);
    assert.equal(calls, 0, 'the server made no outbound provider request');
  });
});
