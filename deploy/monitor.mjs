#!/usr/bin/env node
// External uptime monitor. Run it from a host or scheduler that is NOT the API
// host, so it can see the outage it is meant to report.
//
// Read-only. It never signs in and never reads chart data. Configuration comes
// from the environment only, so no URL secret or webhook token is ever written
// into the repository:
//
//   MONITOR_APP_URL           frontend origin, e.g. https://gptdoc.ai
//   MONITOR_API_URL           API origin, e.g. https://api.gptdoc.ai
//   CRON_SECRET               optional; adds GET /ops/status (sent over HTTPS only)
//   MONITOR_WEBHOOK_URL       optional HTTPS webhook (Slack/Teams/Mattermost/Discord)
//   MONITOR_STATE_FILE        optional; alert only when the result changes
//   MONITOR_TLS_WARN_DAYS     default 14
//   MONITOR_DISK_PATH         optional; check free space on this host path
//   MONITOR_DISK_MIN_FREE_PERCENT  default 10
//   MONITOR_TIMEOUT_MS        default 10000
//
// Exit code: 0 all checks passed, 1 at least one failed, 2 configuration error.
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect as tlsConnect } from 'node:tls';
import { readFile, writeFile, statfs } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const BODY_LIMIT = 512 * 1024;

export function origin(value, name) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`${name} must be a complete origin URL.`); }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error(`${name} must be an origin only, without credentials, path, query or fragment.`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) {
    throw new Error(`${name} must use HTTPS (plain HTTP is allowed for loopback only).`);
  }
  return url;
}

export function readConfig(env = process.env) {
  if (!env.MONITOR_APP_URL && !env.MONITOR_API_URL) throw new Error('Set MONITOR_APP_URL and/or MONITOR_API_URL.');
  const number = (key, fallback) => {
    if (env[key] === undefined || env[key] === '') return fallback;
    const n = Number(env[key]);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${key} must be a non-negative number.`);
    return n;
  };
  let webhook = null;
  if (env.MONITOR_WEBHOOK_URL) {
    try { webhook = new URL(env.MONITOR_WEBHOOK_URL); } catch { throw new Error('MONITOR_WEBHOOK_URL is not a URL.'); }
    if (webhook.protocol !== 'https:' && !LOOPBACK.has(webhook.hostname)) throw new Error('MONITOR_WEBHOOK_URL must use HTTPS.');
  }
  return {
    app: env.MONITOR_APP_URL ? origin(env.MONITOR_APP_URL, 'MONITOR_APP_URL') : null,
    api: env.MONITOR_API_URL ? origin(env.MONITOR_API_URL, 'MONITOR_API_URL') : null,
    cronSecret: env.CRON_SECRET || null,
    webhook,
    stateFile: env.MONITOR_STATE_FILE || null,
    tlsWarnDays: number('MONITOR_TLS_WARN_DAYS', 14),
    diskPath: env.MONITOR_DISK_PATH || null,
    diskMinFreePercent: number('MONITOR_DISK_MIN_FREE_PERCENT', 10),
    timeoutMs: number('MONITOR_TIMEOUT_MS', 10_000),
  };
}

/** One GET. Never follows redirects; returns status, and the body only when asked. */
export function get(url, { headers = {}, readBody = false, timeoutMs = 10_000 } = {}) {
  return new Promise((resolve) => {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
    let settled = false;
    const finish = (result) => { if (!settled) { settled = true; clearTimeout(timer); resolve(result); } };
    const req = request(url, { method: 'GET', headers: { 'User-Agent': 'gptdoc-monitor/1', ...headers } });
    const timer = setTimeout(() => { finish({ status: null, error: 'timeout' }); req.destroy(); }, timeoutMs);
    req.on('response', (res) => {
      if (!readBody) { finish({ status: res.statusCode, error: null }); res.destroy(); return; }
      const chunks = []; let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > BODY_LIMIT) { finish({ status: res.statusCode, error: 'body_too_large' }); res.destroy(); return; }
        chunks.push(chunk);
      });
      res.on('end', () => finish({ status: res.statusCode, error: null, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', () => finish({ status: res.statusCode, error: 'read_error' }));
    });
    req.on('error', () => finish({ status: null, error: 'connection_or_tls_error' }));
    req.end();
  });
}

export function certificateDaysLeft(host, port = 443, timeoutMs = 10_000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => { if (!settled) { settled = true; clearTimeout(timer); resolve(result); socket.destroy(); } };
    const socket = tlsConnect({ host, port, servername: host }, () => {
      const cert = socket.getPeerCertificate();
      const expires = cert?.valid_to ? Date.parse(cert.valid_to) : NaN;
      finish(Number.isNaN(expires) ? { days: null, error: 'no_certificate' } : { days: Math.floor((expires - Date.now()) / 86_400_000), error: null });
    });
    const timer = setTimeout(() => finish({ days: null, error: 'timeout' }), timeoutMs);
    // An invalid or untrusted certificate fails here, which is itself an outage.
    socket.on('error', () => finish({ days: null, error: 'tls_error' }));
  });
}

const describe = (r, expected) => r.error ? r.error : `HTTP ${r.status}${expected ? `, expected ${expected}` : ''}`;

export async function runChecks(config, deps = {}) {
  const fetchOnce = deps.get ?? get;
  const certDays = deps.certificateDaysLeft ?? certificateDaysLeft;
  const disk = deps.statfs ?? statfs;
  const t = config.timeoutMs;
  const checks = [];

  if (config.app) {
    checks.push((async () => {
      const r = await fetchOnce(new URL('/', config.app), { readBody: true, timeoutMs: t });
      // A proxy error page can answer 200; the SPA shell always has its root.
      const ok = r.status === 200 && !r.error && /id=["']root["']/.test(r.body ?? '');
      return { name: 'frontend', ok, detail: ok ? 'HTTP 200' : r.status === 200 && !r.error ? 'HTTP 200 but not the app shell' : describe(r, 200) };
    })());
  }
  if (config.api) {
    for (const path of ['/health', '/ready']) {
      checks.push((async () => {
        const r = await fetchOnce(new URL(path, config.api), { timeoutMs: t });
        return { name: `api ${path}`, ok: r.status === 200, detail: describe(r, r.status === 200 ? null : 200) };
      })());
    }
    if (config.cronSecret) {
      checks.push((async () => {
        if (config.api.protocol !== 'https:' && !LOOPBACK.has(config.api.hostname)) {
          return { name: 'api /ops/status', ok: false, detail: 'refused to send CRON_SECRET without HTTPS' };
        }
        const r = await fetchOnce(new URL('/ops/status', config.api), { headers: { 'X-Cron-Secret': config.cronSecret }, readBody: true, timeoutMs: t });
        // The body is redacted by design (counts and job names only).
        let body = null;
        try { body = JSON.parse(r.body ?? ''); } catch { /* status code alone is enough */ }
        // One check for each thing that is wrong. An alert goes out when the set
        // of failing checks changes, and under a single name it never did: with
        // one job already overdue, the backup stopping changed nothing.
        const problems = (Array.isArray(body?.overdueJobs) ? body.overdueJobs : []).map((job) => ({ name: `job ${String(job)}`, ok: false, detail: 'overdue' }));
        if (body?.failedLoginWarning === true) problems.push({ name: 'failed sign-ins', ok: false, detail: 'many from one address in 15 minutes' });
        // 503 is this endpoint's way of saying it found those; it is working.
        const answered = r.status === 200 || (r.status === 503 && problems.length > 0);
        return [{ name: 'api /ops/status', ok: answered, detail: describe(r, answered ? null : 200) }, ...problems];
      })());
    }
  }
  const tlsHosts = new Set([config.app, config.api].filter((u) => u && u.protocol === 'https:').map((u) => u.host));
  for (const host of tlsHosts) {
    checks.push((async () => {
      const [hostname, port] = host.split(':');
      const r = await certDays(hostname, port ? Number(port) : 443, t);
      if (r.error) return { name: `tls ${host}`, ok: false, detail: r.error };
      return { name: `tls ${host}`, ok: r.days >= config.tlsWarnDays, detail: `certificate expires in ${r.days} days` };
    })());
  }
  if (config.diskPath) {
    checks.push((async () => {
      try {
        const s = await disk(config.diskPath);
        const free = s.blocks > 0 ? Math.floor((s.bavail / s.blocks) * 100) : 0;
        return { name: 'disk', ok: free >= config.diskMinFreePercent, detail: `${free}% free` };
      } catch {
        return { name: 'disk', ok: false, detail: 'could not read disk usage' };
      }
    })());
  }
  return (await Promise.all(checks)).flat();
}

/** Alert on a change in the set of failing checks, including recovery. */
export function decideAlert(results, previousFailing) {
  const failing = results.filter((r) => !r.ok).map((r) => r.name).sort();
  if (previousFailing === null) return { failing, send: failing.length > 0 };
  const changed = failing.length !== previousFailing.length || failing.some((n, i) => n !== previousFailing[i]);
  return { failing, send: changed };
}

export function formatAlert(results, label) {
  const failed = results.filter((r) => !r.ok);
  const head = failed.length ? `GPTDoc monitor: ${failed.length} check(s) failing on ${label}` : `GPTDoc monitor: all checks passing on ${label}`;
  return [head, ...results.map((r) => `${r.ok ? 'OK  ' : 'FAIL'} ${r.name}: ${r.detail}`)].join('\n');
}

export async function sendWebhook(url, text, timeoutMs = 10_000) {
  const body = JSON.stringify({ text, content: text.slice(0, 1900) });
  return new Promise((resolve) => {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } });
    const timer = setTimeout(() => { req.destroy(); resolve(false); }, timeoutMs);
    req.on('response', (res) => { clearTimeout(timer); res.resume(); resolve(res.statusCode >= 200 && res.statusCode < 300); });
    req.on('error', () => { clearTimeout(timer); resolve(false); });
    req.end(body);
  });
}

async function readState(file) {
  if (!file) return null;
  try { const s = JSON.parse(await readFile(file, 'utf8')); return Array.isArray(s.failing) ? s.failing : null; } catch { return null; }
}

export async function main(env = process.env) {
  let config;
  try { config = readConfig(env); } catch (error) { console.error(error.message); return 2; }
  const results = await runChecks(config);
  const label = [config.app?.host, config.api?.host].filter(Boolean).join(' / ');
  const previous = await readState(config.stateFile);
  // Without a state file every failing run alerts, which is the safe default.
  const { failing, send } = config.stateFile ? decideAlert(results, previous) : { failing: results.filter((r) => !r.ok).map((r) => r.name), send: results.some((r) => !r.ok) };
  const text = formatAlert(results, label);
  console.log(text);
  if (send && config.webhook) {
    const delivered = await sendWebhook(config.webhook, text, config.timeoutMs);
    if (!delivered) console.error('Alert webhook delivery failed.');
    // Keep the old state so the next run tries to deliver the alert again.
    if (!delivered) return failing.length ? 1 : 0;
  }
  if (config.stateFile) await writeFile(config.stateFile, JSON.stringify({ failing, checkedAt: new Date().toISOString() }));
  return failing.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
