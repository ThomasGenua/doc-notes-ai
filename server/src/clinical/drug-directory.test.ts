import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDrugDirectory } from './drug-directory.js';

describe('bounded, progressive drug directory lookup', () => {
  it('returns matches without fetching 24 enrichment requests', async () => {
    const calls: URL[] = [];
    const service = createDrugDirectory((async input => {
      const url = new URL(String(input)); calls.push(url);
      return Response.json(url.pathname.includes('drugproduct') ? Array.from({ length: 8 }, (_, i) => ({ drug_code: i + 1, brand_name: 'Synthetic' })) : []);
    }) as typeof fetch);
    const result = await service.search('Synthetic');
    assert.equal(calls.length, 2); assert.equal(result.products.length, 8);
    assert.equal(result.products[0]?.detailsLoaded, false);
  });
  it('uses only the product endpoint for a DIN', async () => {
    let count = 0;
    const service = createDrugDirectory((async () => { count++; return Response.json({ drug_code: 1 }); }) as typeof fetch);
    await service.search('12345678'); assert.equal(count, 1);
  });
  it('deduplicates concurrent metadata requests, expires cache entries and never caches failures', async () => {
    let clock = 0, count = 0, fail = false;
    const service = createDrugDirectory((async () => { count++; return new Response('[]', { status: fail ? 503 : 200 }); }) as typeof fetch, () => clock);
    await Promise.all([service.details(12), service.details(12)]); assert.equal(count, 3);
    await service.details(12); assert.equal(count, 3);
    clock = 900001; await service.details(12); assert.equal(count, 6);
    fail = true; await assert.rejects(service.details(13)); const failedCount = count;
    fail = false; await service.details(13); assert.equal(count, failedCount + 3);
  });
  it('labels partial search results and does not turn a total outage into no matches', async () => {
    const service = createDrugDirectory((async input => String(input).includes('drugproduct')
      ? Response.json([{ drug_code: 1 }]) : new Response('', { status: 503 })) as typeof fetch);
    assert.equal((await service.search('Synthetic')).partial, true);
    const unavailable = createDrugDirectory((async () => new Response('', { status: 503 })) as typeof fetch);
    await assert.rejects(unavailable.search('Synthetic'));
  });
});
