import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createDrugLookup } from './drug-products.js';
const product = { drug_code: 1, brand_name: 'Test product', drug_identification_number: '12345678' };
it('DIN matches return after one request without waiting for product details', async () => {
  const calls: string[] = [];
  const lookup = createDrugLookup(async (input) => { calls.push(String(input)); return Response.json([product]); });
  const rows = await lookup.search('12345678');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /din=12345678/);
  assert.equal(rows[0].detailsLoaded, false);
  assert.equal(rows[0].brandName, 'Test product');
});
it('deduplicates concurrent searches, caches successes and expires them', async () => {
  let calls = 0, now = 0;
  const lookup = createDrugLookup(async () => { calls++; return Response.json([product]); }, () => now);
  await Promise.all([lookup.search('12345678'), lookup.search('12345678')]);
  await lookup.search('12345678');
  assert.equal(calls, 1);
  now = 300_001;
  await lookup.search('12345678');
  assert.equal(calls, 2);
});
it('does not cache upstream failures', async () => {
  let calls = 0;
  const lookup = createDrugLookup(async () => ++calls === 1 ? new Response('', { status: 503 }) : Response.json([product]));
  await assert.rejects(lookup.search('12345678'));
  assert.equal((await lookup.search('12345678')).length, 1);
});
it('deduplicates ingredient products and requests metadata only on selection', async () => {
  const calls: string[] = [];
  const lookup = createDrugLookup(async input => {
    const url = new URL(String(input)); calls.push(url.href);
    if (url.searchParams.has('brandname')) return Response.json([]);
    if (url.searchParams.has('ingredientname')) return Response.json([{ drug_code: 1 }, { drug_code: 1 }]);
    if (url.pathname.includes('drugproduct')) return Response.json([product]);
    return Response.json([]);
  });
  assert.equal((await lookup.search('ingredient')).length, 1);
  assert.equal(calls.length, 3);
  assert.equal((await lookup.details(1)).detailsLoaded, true);
  assert.equal(calls.length, 6);
});
