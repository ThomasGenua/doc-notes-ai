import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkInteractions,
  clearInteractionCache,
  INTERACTION_CACHE_TTL_MS,
  parseInteractionQuery,
  type InteractionQuery,
  type InteractionSourceOptions,
} from './drug-interactions.js';

const realFetch = globalThis.fetch;
const savedKey = process.env.DRUGBANK_API_KEY;
const savedUrl = process.env.DRUGBANK_INTERACTIONS_URL;

function unsetConfiguration(): void {
  delete process.env.DRUGBANK_API_KEY;
  delete process.env.DRUGBANK_INTERACTIONS_URL;
}

afterEach(() => {
  globalThis.fetch = realFetch;
  clearInteractionCache();
  if (savedKey === undefined) delete process.env.DRUGBANK_API_KEY;
  else process.env.DRUGBANK_API_KEY = savedKey;
  if (savedUrl === undefined) delete process.env.DRUGBANK_INTERACTIONS_URL;
  else process.env.DRUGBANK_INTERACTIONS_URL = savedUrl;
});

const query: InteractionQuery = {
  drugs: [
    { name: 'Warfarin', din: '00000001' },
    { name: 'Amiodarone', din: '00000002' },
  ],
};

describe('drug interaction provider seam', () => {
  it('answers unconfigured with one warning and makes zero outbound requests', async () => {
    unsetConfiguration();
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return Response.json({});
    }) as typeof fetch;

    const result = await checkInteractions(query, { apiKey: '', endpoint: '' });
    assert.equal(calls, 0);
    assert.equal(result.source, 'unconfigured');
    assert.deepEqual(result.pairs, []);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0] ?? '', /not licensed/i);
    assert.equal(result.dataset, undefined);
    assert.equal(result.retrievedAt, undefined);
  });

  it('sends only names, DINs and ingredients, and maps only canonical severities', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return Response.json({
        interactions: [
          {
            id: 'DBI-1',
            drug1: 'Warfarin',
            drug2: 'Amiodarone',
            severity: 'contraindicated',
            description: 'Synthetic contraindication',
          },
          {
            id: 'DBI-2',
            drug_a: 'Warfarin',
            drug_b: 'Amiodarone',
            severity_level: 'MAJOR',
            summary: 'Synthetic major',
          },
          {
            id: 'DBI-3',
            drugs: [{ name: 'Warfarin' }, 'Synthetic other'],
            severity: 'moderate',
          },
          {
            id: 'DBI-4',
            drug1: 'Warfarin',
            drug2: 'Amiodarone',
            severity: 'vendor-specific-level',
          },
        ],
      });
    }) as typeof fetch;

    const result = await checkInteractions(query, {
      apiKey: 'synthetic-key',
      endpoint: 'https://drugbank.invalid/v1/interactions',
    });

    assert.ok(capturedInit);
    const request = { url: capturedUrl, init: capturedInit as RequestInit };
    assert.equal(request.url, 'https://drugbank.invalid/v1/interactions');
    assert.equal(request.init.method, 'POST');
    const headers = request.init.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer synthetic-key');

    const body = JSON.parse(String(request.init.body)) as { drugs: Array<Record<string, string>> };
    assert.deepEqual(Object.keys(body), ['drugs']);
    assert.deepEqual(body.drugs, [
      { name: 'Warfarin', din: '00000001' },
      { name: 'Amiodarone', din: '00000002' },
    ]);
    const serialized = JSON.stringify(body).toLowerCase();
    for (const forbidden of ['patient', 'note', 'dob', 'healthcard', 'indication', 'date']) {
      assert.equal(serialized.includes(forbidden), false, `outbound body contained ${forbidden}`);
    }

    assert.equal(result.source, 'licensed');
    assert.deepEqual(result.pairs.map((pair) => pair.severity), [
      'contraindicated',
      'major',
      'moderate',
      'unknown',
    ]);
    assert.equal(result.pairs[0]?.sourceId, 'DBI-1');
    assert.equal(result.dataset, 'DrugBank Clinical API');
    assert.ok(result.retrievedAt);
  });

  it('turns a timeout into a warning instead of throwing or claiming safety', async () => {
    let attempts = 0;
    globalThis.fetch = ((_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      attempts += 1;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'TimeoutError'));
        });
      });
    }) as typeof fetch;

    const result = await checkInteractions(query, {
      apiKey: 'synthetic-key',
      endpoint: 'https://drugbank.invalid/v1/interactions',
      timeoutMs: 20,
    });

    assert.equal(attempts, 2, 'one retry after the initial timeout');
    assert.equal(result.source, 'licensed');
    assert.deepEqual(result.pairs, []);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0] ?? '', /time limit|did not respond/i);
    assert.equal(result.retrievedAt, undefined);
  });

  it('caches by the sorted drug set for seven days without using a drug name as the key', async () => {
    let calls = 0;
    let clock = 1_000;
    const cache = new Map();
    const options: InteractionSourceOptions = {
      apiKey: 'synthetic-key',
      endpoint: 'https://drugbank.invalid/v1/interactions',
      cache,
      now: () => clock,
      fetchImpl: (async () => {
        calls += 1;
        return Response.json({ interactions: [] });
      }) as typeof fetch,
    };

    await checkInteractions(query, options);
    const second = await checkInteractions({ drugs: [...query.drugs].reverse() }, options);
    assert.equal(calls, 1);
    assert.equal(second.cached, true);
    assert.equal([...cache.keys()][0]?.includes('warfarin'), false, 'cache key must be opaque');

    clock += INTERACTION_CACHE_TTL_MS + 1;
    await checkInteractions(query, options);
    assert.equal(calls, 2);
  });

  it('does not treat an unreadable licensed response as "no interactions"', async () => {
    globalThis.fetch = (async () => Response.json({ unexpected: true })) as typeof fetch;
    const result = await checkInteractions(query, {
      apiKey: 'synthetic-key',
      endpoint: 'https://drugbank.invalid/v1/interactions',
    });
    assert.deepEqual(result.pairs, []);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0] ?? '', /does not recognise/i);
  });
});

describe('interaction request body', () => {
  it('accepts names, DINs and ingredients only', () => {
    const parsed = parseInteractionQuery({
      drugs: [
        { name: 'Warfarin', din: '00000001', ingredient: 'warfarin sodium' },
        { name: 'Amiodarone' },
      ],
    });
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.deepEqual(parsed.query.drugs, [
        { name: 'Warfarin', din: '00000001', ingredient: 'warfarin sodium' },
        { name: 'Amiodarone' },
      ]);
    }
  });

  it('rejects a patient identifier, a note, a date and unknown top-level keys', () => {
    for (const body of [
      { drugs: [{ name: 'Warfarin', patientName: 'Synthetic' }, { name: 'Amiodarone' }] },
      { drugs: [{ name: 'Warfarin', note: 'Synthetic note' }, { name: 'Amiodarone' }] },
      { drugs: [{ name: 'Warfarin', date: '2026-01-01' }, { name: 'Amiodarone' }] },
      { patientId: 'synthetic', drugs: [{ name: 'Warfarin' }, { name: 'Amiodarone' }] },
    ]) {
      const parsed = parseInteractionQuery(body);
      assert.equal(parsed.ok, false);
    }
  });

  it('rejects line breaks and more than ten medications', () => {
    assert.equal(
      parseInteractionQuery({
        drugs: [{ name: 'Warfarin\nSynthetic note' }, { name: 'Amiodarone' }],
      }).ok,
      false,
    );
    const eleven = Array.from({ length: 11 }, (_, index) => ({ name: `Synthetic ${index}` }));
    assert.equal(parseInteractionQuery({ drugs: eleven }).ok, false);
  });
});
