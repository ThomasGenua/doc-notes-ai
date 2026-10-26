const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { serveBundledUi } = require('../web-server.cjs');
test('bundled UI is loopback-only, SPA-aware and denies other hosts or writes', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gptdoc-web-test-'));
  await fs.writeFile(path.join(root, 'index.html'), '<html>synthetic UI</html>');
  await fs.writeFile(path.join(root, 'script.js'), 'void 0;');
  const server = await serveBundledUi(root, 0, '127.0.0.1');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await fs.rm(root, { recursive: true, force: true }); });
  assert.equal(server.address().address, '127.0.0.1');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const app = await fetch(origin + '/app'); assert.equal(app.status, 200); assert.match(await app.text(), /synthetic/);
  assert.equal((await fetch(origin + '/script.js')).headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal((await fetch(origin, { method: 'POST' })).status, 405);
  const wrongHost = await new Promise((resolve, reject) => {
    http.get(origin, { headers: { Host: 'evil.test' } }, response => { response.resume(); resolve(response.statusCode); }).on('error', reject);
  });
  assert.equal(wrongHost, 403);
  assert.equal((await fetch(origin + '/%2e%2e%5csecret.txt')).status, 403);
  assert.equal((await fetch(origin + '/missing.js')).status, 404);
});
