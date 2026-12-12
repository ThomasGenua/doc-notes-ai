import { it } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import express from 'express';

it('only sends fixed, single-visit homepage events with consent and a configured provider', async () => {
  process.env.JWT_SIGNING_KEY ??= 'landing-test-signing-key-long-enough-to-pass';
  process.env.TOTP_ENCRYPTION_KEY ??= Buffer.from('a'.repeat(32)).toString('base64');
  process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
  const { landingAnalyticsRoutes } = await import('./landing-analytics.js');
  const app = express();
  app.use(express.json());
  const events: RequestInit[] = [];
  const record: typeof fetch = async (_url, init) => {
    events.push(init!);
    return new Response(null, { status: 204 });
  };
  landingAnalyticsRoutes(app, undefined, record);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/public/homepage-visit';
  const post = async (body: object, headers = {}, suffix = '') => (await fetch(url + suffix, {
    method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers },
  })).status;
  const allowed = { consent: true };
  try {
    assert.equal(await post(allowed), 404);
    landingAnalyticsRoutes(app, 'synthetic', record);
    assert.equal(await post({ consent: false }), 400);
    assert.equal(await post({ ...allowed, chart: 'private' }), 400);
    assert.equal(await post(allowed, { Cookie: 'private=value' }), 400);
    assert.equal(await post(allowed, {}, '?id=private'), 400);
    assert.equal(await post(allowed, { Referer: 'https://example.test/private' }), 204);
    assert.equal(await post(allowed), 204);
    assert.equal(events.length, 2);
    assert.doesNotMatch(JSON.stringify(events), /private/);
    const [first, second] = events.map(event => JSON.parse(String(event.body)));
    assert.notEqual(first.client_id, second.client_id);
    assert.deepEqual(first.events, [{ name: 'page_view', params: { page_location: 'https://gptdoc.ai/', page_title: 'GPTDoc' } }]);
  } finally { server.close(); }
});
