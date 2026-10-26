const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };

/** Serves packaged, public UI assets only. No filesystem API or patient data.
 * A busy port fails startup rather than trusting a different local server. */
async function serveBundledUi(root, port, hostname = 'localhost') {
  root = await fs.realpath(root);
  await fs.access(path.join(root, 'index.html'));
  const server = http.createServer(async (request, response) => {
    const reply = (status, text) => { response.writeHead(status, { 'Content-Type': 'text/plain' }); response.end(text); };
    if (!['GET', 'HEAD'].includes(request.method)) return reply(405, 'Method not allowed');
    const actualPort = server.address()?.port;
    if (request.headers.host !== `${hostname}:${actualPort}`) return reply(403, 'Invalid host');
    try {
      const pathname = decodeURIComponent(new URL(request.url, `http://${hostname}`).pathname);
      let file = path.resolve(root, '.' + pathname);
      const relative = path.relative(root, file);
      if (relative.startsWith('..') || path.isAbsolute(relative) || pathname.includes('\\')) return reply(403, 'Invalid path');
      if (!path.extname(file)) file = path.join(root, 'index.html');
      const canonical = await fs.realpath(file);
      if (!canonical.startsWith(root + path.sep)) return reply(403, 'Invalid asset');
      const bytes = await fs.readFile(canonical);
      response.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" });
      response.end(request.method === 'HEAD' ? undefined : bytes);
    } catch { reply(404, 'Asset not found'); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  server.unref();
  return server;
}
module.exports = { serveBundledUi };
