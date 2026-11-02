#!/usr/bin/env node
// Read-only. No login, cookies, tokens, response bodies, redirects or TLS bypass.
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export function target(value, origin = false) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Use a complete API origin URL.'); }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Use only an origin, without credentials, path, query or fragment.');
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(origin && loopback && url.protocol === 'http:')) throw new Error('Use HTTPS, or HTTP loopback for the direct local origin.');
  return url;
}

export function probe(base, upgrade, timeoutMs = 8000) {
  return new Promise(resolve => {
    const url = new URL(upgrade ? '/realtime' : '/ready', base);
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
    let settled = false;
    const finish = result => { if (!settled) { settled = true; clearTimeout(timer); resolve(result); } };
    const req = request(url, { method: 'GET', headers: upgrade ? {
      Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
    } : {} });
    const timer = setTimeout(() => { finish({ status: null, error: 'timeout' }); req.destroy(); }, timeoutMs);
    req.on('response', res => { finish({ status: res.statusCode, error: null }); res.destroy(); });
    req.on('upgrade', (res, socket) => { finish({ status: res.statusCode, error: null }); socket.destroy(); });
    req.on('error', () => finish({ status: null, error: 'connection_or_tls_error' }));
    req.end();
  });
}

export function diagnosis(publicCheck, originCheck) {
  const publicStatus = publicCheck.realtime.status, originStatus = originCheck?.realtime.status;
  if (publicStatus === 101 || originStatus === 101) return 'STOP: an unauthenticated upgrade succeeded. Review authentication before using real patient data.';
  if (originStatus === 401 && publicStatus === 404) return 'The local API recognizes /realtime but the public route does not. Inspect the reverse proxy or tunnel route, path rewrites and WebSocket forwarding.';
  if (originStatus === 404 && publicStatus === 404) return 'The local origin also lacks the upgrade handler. Verify this is the API port and that the deployed build starts server/dist/index.js, not the Express app module alone.';
  if (publicStatus === 401 && (!originCheck || originStatus === 401)) return 'Unauthenticated upgrade routing responds as expected. A signed-in browser connection (101), event delivery and reconnect still need testing.';
  if (!originCheck) return 'Public result alone cannot identify the cause. Run this on the Linux server with its direct API origin URL.';
  return 'Inconclusive. Check the ready and upgrade statuses, listening port and proxy route; do not disable TLS or authentication to make this pass.';
}

export async function check(publicUrl, originUrl) {
  const inspect = async url => {
    const [ready, realtime] = await Promise.all([probe(url, false), probe(url, true)]);
    return { origin: url.origin, ready, realtime };
  };
  const [publicCheck, originCheck] = await Promise.all([inspect(target(publicUrl)), originUrl ? inspect(target(originUrl, true)) : null]);
  return { mode: 'read_only_unauthenticated', public: publicCheck, origin: originCheck,
    conclusion: diagnosis(publicCheck, originCheck), productionFixed: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { 'public-url': { type: 'string', default: 'https://api.gptdoc.ai' }, 'origin-url': { type: 'string' } } });
    console.log(JSON.stringify(await check(values['public-url'], values['origin-url']), null, 2));
  } catch {
    console.error('Usage: node deploy/check-realtime.mjs --public-url https://api.gptdoc.ai --origin-url http://127.0.0.1:8080 (use your actual local API port; no credentials).');
    process.exitCode = 2;
  }
}
