import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

test('every local Docker COPY source exists before a release reaches Docker', () => {
  for (const dockerfile of ['server/Dockerfile', 'Dockerfile.frontend']) {
    let checked = 0;
    for (const line of read(dockerfile).split(/\r?\n/)) {
      if (!line.startsWith('COPY ') || line.includes('--from=')) continue;
      const sources = line.slice(5).trim().split(/\s+/).slice(0, -1);
      for (const source of sources) {
        assert.ok(existsSync(resolve(root, source)), `${dockerfile}: missing COPY source ${source}`);
        checked++;
      }
    }
    assert.ok(checked > 0, `${dockerfile}: no local COPY instructions were checked`);
  }
});

test('Compose entrypoints and proxy configuration are shipped with LF shell scripts', () => {
  for (const path of ['compose.production.yml', 'deploy/Caddyfile', 'deploy/nginx-frontend.conf']) {
    assert.ok(read(path).trim().length > 0, path);
  }
  for (const path of ['deploy/initdb/01-roles.sh', 'server/scripts/docker-migrate.sh']) {
    const script = read(path);
    assert.ok(script.startsWith('#!'), path);
    assert.ok(!script.includes('\r'), `${path}: CRLF breaks Linux shebangs`);
  }
  assert.match(read('server/Dockerfile'), /COPY database\/migrations/);
  assert.match(read('server/scripts/docker-migrate.sh'), /dist\/ops\/scripts\/migrate\.js/);
  assert.match(read('.dockerignore'), /^\*\*\/\.env$/m);
  assert.match(read('.dockerignore'), /^\*\*\/node_modules$/m);
});

test('browser storage setup has one bucket creator and retains security smoke checks', () => {
  const script = read('deploy/object-storage.sh');
  assert.doesNotMatch(script, /-e MINIO_DEFAULT_BUCKETS=/);
  assert.match(script, /storage_ensure_bucket "\$ENDPOINT" "\$BUCKET" "\$AWS_DEFAULT_REGION"/);
  assert.ok(script.indexOf('storage_ensure_bucket "$ENDPOINT"') < script.indexOf('s3api put-object'));
  assert.match(read('deploy/storage-s3.sh'), /s3api create-bucket/);
  assert.match(read('deploy/storage-s3.sh'), /s3api head-bucket/);
  assert.match(script, /server-side-encryption AES256/);
  assert.match(script, /anonymous_status.*== 403/);
  assert.match(script, /object storage allowed an unconfigured browser origin/);
});

test('Nginx serves the isolated practice entry and known app routes, not unknown pages', () => {
  const route = read('deploy/nginx-frontend.conf').match(/location ~ (\S+) \{/);
  assert.ok(route, 'No explicit SPA route pattern');
  const pattern = new RegExp(route[1]!);
  // /admin is the operator's console. Its sections are a query string on that
  // one address, so it needs this entry and no other.
  for (const path of ['/app', '/setup', '/auth', '/portal', '/companion', '/mobile-transfer', '/find-care', '/admin', '/front-desk']) {
    assert.ok(pattern.test(path), `Missing app entry: ${path}`);
    assert.ok(pattern.test(path + '/'), `Missing trailing-slash entry: ${path}`);
  }
  for (const path of ['/pricing', '/practice', '/not-a-page', '/practice/unknown', '/app/unknown', '/admin/unknown', '/administrator', '/front-desk/unknown']) assert.ok(!pattern.test(path));
  const publicRoute = read('deploy/nginx-frontend.conf').match(/location ~ (\S+) \{ try_files \/\$1\/index\.html =404; \}/);
  assert.ok(publicRoute, 'Public deep links must use their own generated documents');
  const entries = new RegExp(publicRoute[1]!);
  for (const path of ['/practice', '/practice/', '/pricing', '/pricing/']) assert.ok(entries.test(path));
  for (const path of ['/practice/nope', '/pricing/nope', '/app']) assert.ok(!entries.test(path));
});

test('every application address the app routes is one the web server serves', () => {
  const pattern = new RegExp(read('deploy/nginx-frontend.conf').match(/location ~ (\S+) \{/)![1]!);
  // The marketing pages are built as files of their own; the rest needs the application's document.
  const built = new Set([...read('src/prerender.tsx').matchAll(/'(\/[a-z0-9-]*)': [A-Z]/g)].map((match) => match[1]!));
  assert.ok(built.has('/pricing') && built.has('/practice'), 'The built pages were not found');
  const routed = [...read('src/App.tsx').matchAll(/<Route path="(\/[^"]*)"/g)].map((match) => match[1]!);
  assert.ok(routed.length > 10, 'The application routes were not found');
  for (const path of routed) {
    // The EMR test adapter's two addresses are written by the build that enables it.
    if (built.has(path) || path.startsWith('/oscar/')) continue;
    assert.ok(pattern.test(path), `${path} opens from inside the app, and is a 404 when opened or refreshed directly`);
  }
});

test('no other site can show the application inside its own page', () => {
  const nginx = read('deploy/nginx-frontend.conf');
  assert.match(nginx, /^ {2}add_header X-Frame-Options "SAMEORIGIN" always;$/m);
  assert.match(nginx, /^ {2}add_header Content-Security-Policy "frame-ancestors 'self'; base-uri 'self'" always;$/m);
  // A location that sets a header of its own drops the server's: only the build's assets may.
  const own = [...nginx.matchAll(/^ {2}location ([^{\n]+) \{([^}]*)\}/gm)].filter((match) => match[2]!.includes('add_header')).map((match) => match[1]!.trim());
  assert.deepEqual(own, ['/assets/']);
});
