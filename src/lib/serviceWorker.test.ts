import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * What the service worker is allowed to put in CacheStorage.
 *
 * This is the one part of the worker that is a safety property rather than a
 * performance one. CacheStorage survives sign-out, is readable from the
 * developer console, and is not covered by the localStorage purge in
 * phiStorage.ts — so anything cached from an API response is patient data left
 * on a shared workstation for the next person who sits down.
 *
 * public/sw.js is served verbatim to the browser and cannot be imported, so it
 * is evaluated here against stub globals and its `mayCache` is exercised
 * directly. Testing it through a real worker would need a browser; testing it
 * not at all would leave the allowlist as a comment claiming something nobody
 * checks.
 */

const ORIGIN = 'https://app.example.com';

function loadMayCache(): (request: { method: string; url: string }) => boolean {
  const source = readFileSync('public/sw.js', 'utf8');

  const self = {
    location: { origin: ORIGIN },
    addEventListener: () => {},
    skipWaiting: () => {},
    clients: { claim: () => {} },
  };
  const caches = {
    open: async () => ({ addAll: async () => {}, put: async () => {} }),
    keys: async () => [],
    match: async () => undefined,
    delete: async () => {},
  };

  const factory = new Function(
    'self',
    'caches',
    `${source}\n;return mayCache;`,
  ) as (s: unknown, c: unknown) => (request: { method: string; url: string }) => boolean;

  return factory(self, caches);
}

const mayCache = loadMayCache();
const get = (url: string) => ({ method: 'GET', url });

it('never substitutes a cached homepage for a deep link or caches a deep link as the homepage', async () => {
  let handler!: (event: { request: unknown; respondWith: (result: Promise<Response>) => void }) => void;
  const writes: unknown[][] = [];
  const cache = { open: async () => ({ put: async (...args: unknown[]) => writes.push(args) }),
    match: async () => new Response('old homepage') };
  const worker = { location: { origin: ORIGIN }, addEventListener: (name: string, fn: typeof handler) => { if (name === 'fetch') handler = fn; } };
  let offline = false;
  const fetch = async () => {
    if (offline) throw Error('offline');
    return { ok: true, redirected: false, type: 'basic', clone: () => new Response('public page') };
  };
  new Function('self', 'caches', 'fetch', readFileSync('public/sw.js', 'utf8'))(worker, cache, fetch);
  const navigate = (path: string) => new Promise<Response>(resolve => handler({
    request: { ...get(ORIGIN + path), mode: 'navigate' }, respondWith: resolve,
  }));
  for (const path of ['/pricing?from=home', '/practice/']) await navigate(path);
  expect(writes).toEqual([]);
  await navigate('/');
  expect(writes).toHaveLength(1);
  offline = true;
  for (const path of ['/pricing/', '/practice']) expect((await navigate(path)).status).toBe(503);
});

describe('the service worker cache allowlist', () => {
  it('leaves the build output to the network', () => {
    // Served from CacheStorage, Chrome aborted a lazily loaded chunk now and
    // then, and the app showed "Server is busy". The HTTP cache keeps them.
    expect(mayCache(get(`${ORIGIN}/assets/index-a1b2c3d4.js`))).toBe(false);
    expect(mayCache(get(`${ORIGIN}/assets/index-a1b2c3d4.css`))).toBe(false);
  });

  it('caches the shell, and nothing else at the root', () => {
    for (const path of ['/', '/index.html']) {
      expect(mayCache(get(`${ORIGIN}${path}`)), path).toBe(true);
    }
    for (const path of ['/favicon.png', '/manifest.webmanifest', '/robots.txt', '/patients']) {
      expect(mayCache(get(`${ORIGIN}${path}`)), path).toBe(false);
    }
  });

  it('never caches anything that could carry patient data', () => {
    // Written as an allowlist precisely so this holds without anyone having to
    // enumerate the API surface. These are the paths that would be reachable
    // if a reverse proxy put the API on the app's own origin — an ordinary
    // deployment choice that a denylist would silently fail to cover.
    const dangerous = [
      '/api/patients/123',
      '/ai/voice-to-note',
      '/transcribe-audio',
      '/auth/refresh',
      '/storage/patient-documents/phys-1/encounter-audio/abc.wav',
      '/functions/v1/voice-to-note',
      '/rest/v1/patient_notes',
    ];
    for (const path of dangerous) {
      expect(mayCache(get(`${ORIGIN}${path}`)), path).toBe(false);
    }
  });

  it('never caches a non-GET request', () => {
    // A POST to a static-looking path is not a static file, and its response
    // is whatever the server made of the body.
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(mayCache({ method, url: `${ORIGIN}/index.html` }), method).toBe(false);
    }
  });

  it('never caches another origin', () => {
    // The API is a separate origin in the default deployment, and an opaque
    // cross-origin response has an unreadable status — caching one stores an
    // error and serves it back as though it were the asset.
    expect(mayCache(get('https://api.example.com/index.html'))).toBe(false);
    expect(mayCache(get('https://api.example.com/patients/123'))).toBe(false);
  });

  it('leaves the companion manifest, signalling and audio to the network', () => {
    // The companion route gets its own manifest so a phone can install the
    // capture screen. The worker itself still caches only the empty shell.
    for (const path of ['/companion', '/companion.webmanifest', '/companion/exchange', '/companion/renegotiate',
      '/scribe/recordings/reserve', '/scribe/recordings/complete', '/scribe/recordings/reconcile']) {
      expect(mayCache(get(`${ORIGIN}${path}`)), path).toBe(false);
    }
  });

  it('does not treat a static path with a query string as the static file', () => {
    // `/index.html?patient=123` is not the shell, and a signed URL is exactly
    // this shape: a path that looks harmless with everything in the query.
    expect(mayCache(get(`${ORIGIN}/index.html?patient=123`))).toBe(false);
    expect(mayCache(get(`${ORIGIN}/assets/index-a1b2c3d4.js?token=secret`))).toBe(false);
  });
});
