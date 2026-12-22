import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readConfig, runChecks, decideAlert, formatAlert, main } from './monitor.mjs';

let base, seen = [], webhookBodies = [], state = { ready: 200, shell: true };
const server = createServer((req, res) => {
  seen.push({ url: req.url, headers: req.headers });
  if (req.method === 'POST' && req.url === '/hook') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { webhookBodies.push(JSON.parse(body)); res.writeHead(204); res.end(); });
    return;
  }
  if (req.url === '/') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(state.shell ? '<div id="root"></div>' : '<h1>Bad gateway</h1>'); }
  else if (req.url === '/health') { res.writeHead(200); res.end('{"status":"ok"}'); }
  else if (req.url === '/ready') { res.writeHead(state.ready); res.end('{}'); }
  else if (req.url === '/ops/status') {
    const ok = req.headers['x-cron-secret'] === 'test-secret';
    res.writeHead(ok ? 503 : 401, { 'Content-Type': 'application/json' });
    res.end(ok ? JSON.stringify({ status: 'degraded', overdueJobs: ['backup'], failedLoginWarning: false }) : '{}');
  } else { res.writeHead(302, { Location: 'https://elsewhere.test/' }); res.end(); }
});
let dir;
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  dir = await mkdtemp(path.join(tmpdir(), 'gptdoc-monitor-'));
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
  await new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
});

it('refuses credentials, paths and plain HTTP to a remote host', () => {
  for (const value of ['https://u:p@example.com', 'https://example.com/x', 'https://example.com/?t=1', 'http://example.com']) {
    assert.throws(() => readConfig({ MONITOR_API_URL: value }));
  }
  assert.throws(() => readConfig({}));
  assert.throws(() => readConfig({ MONITOR_API_URL: 'https://api.example.com', MONITOR_WEBHOOK_URL: 'http://hooks.example.com/x' }));
  assert.equal(readConfig({ MONITOR_API_URL: 'http://127.0.0.1:8080' }).api.port, '8080');
});

it('checks the app shell, liveness, readiness and the ops status', async () => {
  seen = []; state = { ready: 503, shell: true };
  const config = readConfig({ MONITOR_APP_URL: base, MONITOR_API_URL: base, CRON_SECRET: 'test-secret' });
  const results = Object.fromEntries((await runChecks(config)).map((r) => [r.name, r]));
  assert.equal(results.frontend.ok, true);
  assert.equal(results['api /health'].ok, true);
  assert.equal(results['api /ready'].ok, false);
  assert.match(results['api /ready'].detail, /503/);
  // The endpoint is answering; what it reports is a check of its own.
  assert.equal(results['api /ops/status'].ok, true);
  assert.equal(results['job backup'].ok, false);
  assert.equal(results['job backup'].detail, 'overdue');
  // The secret only goes to /ops/status.
  for (const r of seen.filter((s) => s.url !== '/ops/status')) assert.equal(r.headers['x-cron-secret'], undefined);
});

it('treats a 200 that is not the app shell as down', async () => {
  state = { ready: 200, shell: false };
  const [frontend] = await runChecks(readConfig({ MONITOR_APP_URL: base }));
  assert.equal(frontend.ok, false);
  assert.match(frontend.detail, /not the app shell/);
});

it('flags a certificate close to expiry and low disk space', async () => {
  const config = readConfig({ MONITOR_API_URL: 'https://api.example.test', MONITOR_DISK_PATH: '/', MONITOR_TLS_WARN_DAYS: '14' });
  const results = await runChecks(config, {
    get: async () => ({ status: 200, error: null }),
    certificateDaysLeft: async () => ({ days: 5, error: null }),
    statfs: async () => ({ blocks: 100, bavail: 4 }),
  });
  const byName = Object.fromEntries(results.map((r) => [r.name, r]));
  assert.equal(byName['tls api.example.test'].ok, false);
  assert.equal(byName.disk.ok, false);
  assert.match(byName.disk.detail, /4% free/);
});

it('alerts when another job falls behind while one already is, and when one recovers', async () => {
  const failingWith = async (body, status = 503) => {
    const results = await runChecks({ ...readConfig({ MONITOR_API_URL: 'http://127.0.0.1:1', CRON_SECRET: 's' }) }, {
      get: async (url) => (url.pathname === '/ops/status' ? { status, error: null, body: JSON.stringify(body) } : { status: 200, error: null }),
    });
    return results;
  };
  const drillOnly = await failingWith({ overdueJobs: ['restore-drill'] });
  const { failing } = decideAlert(drillOnly, null);
  assert.deepEqual(failing, ['job restore-drill']);
  assert.equal(decideAlert(await failingWith({ overdueJobs: ['restore-drill'] }), failing).send, false);

  const both = decideAlert(await failingWith({ overdueJobs: ['restore-drill', 'backup'], failedLoginWarning: true }), failing);
  assert.equal(both.send, true, 'the backup stopping went unreported');
  assert.deepEqual(both.failing, ['failed sign-ins', 'job backup', 'job restore-drill']);
  assert.equal(decideAlert(await failingWith({ overdueJobs: [] }, 200), both.failing).send, true);

  // A 503 with nothing in it is a fault, not a report.
  const [status] = (await failingWith({})).filter((r) => r.name === 'api /ops/status');
  assert.equal(status.ok, false);
});

it('alerts on a change only, including recovery', () => {
  const down = [{ name: 'api /ready', ok: false }, { name: 'api /health', ok: true }];
  const up = [{ name: 'api /ready', ok: true }, { name: 'api /health', ok: true }];
  assert.equal(decideAlert(down, null).send, true);
  assert.equal(decideAlert(up, null).send, false);
  assert.equal(decideAlert(down, ['api /ready']).send, false);
  assert.equal(decideAlert(up, ['api /ready']).send, true);
  assert.match(formatAlert(up, 'x'), /all checks passing/);
});

it('posts once per change to the webhook and records state', async () => {
  webhookBodies = []; state = { ready: 503, shell: true };
  const env = { MONITOR_API_URL: base, MONITOR_WEBHOOK_URL: `${base}/hook`, MONITOR_STATE_FILE: path.join(dir, 'state.json') };
  assert.equal(await main(env), 1);
  assert.equal(await main(env), 1);
  assert.equal(webhookBodies.length, 1);
  assert.match(webhookBodies[0].text, /FAIL api \/ready/);
  state = { ready: 200, shell: true };
  assert.equal(await main(env), 0);
  assert.equal(webhookBodies.length, 2);
  assert.match(webhookBodies[1].text, /all checks passing/);
  assert.deepEqual(JSON.parse(await readFile(env.MONITOR_STATE_FILE, 'utf8')).failing, []);
});

it('returns 2 for configuration errors', async () => {
  assert.equal(await main({}), 2);
});
