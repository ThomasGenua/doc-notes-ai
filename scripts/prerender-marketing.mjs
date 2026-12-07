import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

// Public, patient-free routes only. No API requests or clinical/auth providers.
// Vite's SSR module loader emits jsxDEV; use the matching React runtime.
// These public HTML snapshots are replaced by the browser app, not hydrated.
process.env.NODE_ENV = 'development';
const { createServer } = await import('vite');
const server = await createServer({ mode: 'production', optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true }, appType: 'custom',
  ssr: { noExternal: ['react-helmet-async'] } });
try {
  const { render, paths } = await server.ssrLoadModule('/src/prerender.tsx');
  const template = await readFile('dist/app.html', 'utf8').catch(() => readFile('dist/index.html', 'utf8'));
  const manifest = JSON.parse(await readFile('dist/.vite/manifest.json', 'utf8'));
  for (const path of paths) {
    let { body, head } = render(path);
    for (const [source, asset] of Object.entries(manifest)) {
      body = body.replaceAll('/' + source, '/' + asset.file);
    }
    if (body.includes('/src/')) throw new Error('Unresolved prerender asset on ' + path);
    // Page metadata replaces the generic document title and marketing metadata.
    const html = template.replace(/<title>[\s\S]*?<\/title>/g, '')
      .replace(/<meta (?:name="(?:description|robots|twitter:[^"]+)"|property="og:[^"]+")[^>]*>/g, '')
      .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '')
      .replace('</head>', head + '</head>')
      .replace(/<div id="root">[\s\S]*?<\/div>/, '<div id="root">' + body + '</div>');
    const file = path === '/' ? 'dist/index.html' : path === '/404' ? 'dist/404.html' : 'dist' + path + '/index.html';
    await mkdir(resolve(file, '..'), { recursive: true });
    await writeFile(file, html);
    console.log('Prerendered ' + path);
  }
  // SPA fallback must not serve a stale homepage title or indexed fake page.
  const appShell = template.replace(/<title>[\s\S]*?<\/title>/, '<title>GPTDoc</title>');
  await writeFile('dist/app.html', appShell);
  // A static host must also resolve direct links from the test adapter and its OAuth callback.
  if (server.config.env.VITE_OSCAR_TEST_MODE_ENABLED === 'true') {
    for (const route of ['callback', 'filing']) {
      const directory = resolve('dist/oscar', route);
      await mkdir(directory, { recursive: true });
      await writeFile(resolve(directory, 'index.html'), appShell);
    }
  }
} finally { await server.close(); }
