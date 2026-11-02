import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { target, probe, diagnosis } from './check-realtime.mjs';

let base, seen = [];
const server = createServer((req, res) => {
  seen.push(req.headers);
  if (req.url === '/ready') { res.writeHead(200); res.end('never output this body'); }
  else { res.writeHead(302, { Location: '/secret-destination' }); res.end(); }
});
server.on('upgrade', (req, socket) => { seen.push(req.headers); socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n'); });
before(async () => { await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); base = new URL(`http://127.0.0.1:${server.address().port}`); });
after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
it('rejects credentials, paths, query strings and unsafe plain HTTP', () => {
  for (const value of ['https://user:pass@example.com', 'https://example.com/path', 'https://example.com/?token=x', 'https://example.com/#x', 'http://example.com']) assert.throws(() => target(value));
  assert.throws(() => target('http://192.168.1.10', true));
  assert.equal(target('http://127.0.0.1:8080', true).port, '8080');
});
it('returns only status and safe errors without sending credentials', async () => {
  assert.deepEqual(await probe(base, false), { status: 200, error: null });
  assert.deepEqual(await probe(base, true), { status: 401, error: null });
  for (const headers of seen) { assert.equal(headers.authorization, undefined); assert.equal(headers.cookie, undefined); }
});
it('distinguishes routing, wrong entrypoint, unverified auth and insecure upgrade', () => {
  const result = status => ({ realtime: { status } });
  assert.match(diagnosis(result(404), result(401)), /reverse proxy/);
  assert.match(diagnosis(result(404), result(404)), /index.js/);
  assert.match(diagnosis(result(401), result(401)), /still need testing/);
  assert.match(diagnosis(result(101), result(401)), /STOP/);
  assert.match(diagnosis(result(404), null), /cannot identify/);
});
it('bounds stalled requests and does not follow redirects', async () => {
  const hanging = createServer(() => {});
  await new Promise(resolve => hanging.listen(0, '127.0.0.1', resolve));
  try { assert.equal((await probe(new URL(`http://127.0.0.1:${hanging.address().port}`), false, 30)).error, 'timeout'); }
  finally { hanging.closeAllConnections(); await new Promise(resolve => hanging.close(resolve)); }
  const redirect = createServer((_req, res) => { res.writeHead(302, { Location: base.href }); res.end(); });
  await new Promise(resolve => redirect.listen(0, '127.0.0.1', resolve));
  const beforeCount = seen.length;
  try { assert.equal((await probe(new URL(`http://127.0.0.1:${redirect.address().port}`), false)).status, 302); }
  finally { redirect.closeAllConnections(); await new Promise(resolve => redirect.close(resolve)); }
  assert.equal(seen.length, beforeCount);
});
