/*
 * Service worker for GPTDoc.
 *
 * It exists so the app can be installed to a phone's home screen — a scribe is
 * a phone-in-the-room product, and a browser tab is not that. Chrome will only
 * offer installation if a service worker with a fetch handler is registered.
 *
 * WHAT IT MAY CACHE IS AN ALLOWLIST, NOT A DENYLIST.
 *
 * The obvious way to write this is "cache everything except the API". That is
 * one deployment change away from caching patient data: the API base is a
 * separate origin today (VITE_API_URL), but a reverse proxy putting it under
 * /api on the same origin is an ordinary thing to do, and nothing in this file
 * would notice. Cached responses live in CacheStorage, which survives sign-out,
 * is readable from the developer console, and is not covered by the localStorage
 * purge in src/lib/phiStorage.ts.
 *
 * So only one thing is ever stored: the app shell. It is the same for every
 * user and contains no patient data. Everything else — the build's own files,
 * every API call, every upload, every signed URL — goes to the network and its
 * response is never touched.
 *
 * The build's content-hashed files used to be served from here too. Chrome then
 * aborted a lazily loaded chunk now and then, which the app shows as "Server is
 * busy": a stress run of 300 reloads saw ten aborted chunk requests and two
 * dashboards that never appeared, and none of either with those files left to
 * the network. The browser's own HTTP cache keeps hashed files anyway.
 */

const VERSION = 'gptdoc-v5';
const SHELL = '/index.html';

/** The app shell: identical for every user. */
const STATIC_FILES = new Set(['/', '/index.html']);

/** True only for requests whose response cannot contain patient data. */
function mayCache(request) {
  if (request.method !== 'GET') return false;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  // A query string on a static path is how a cache-busting or tracking
  // parameter arrives; treat it as not-the-static-file.
  if (url.search) return false;

  return STATIC_FILES.has(url.pathname);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll([SHELL]))
      // A failed precache must not leave the worker uninstalled forever; the
      // shell is fetched again on first navigation.
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Navigations: network first so a signed-in clinician always gets the current
  // build, falling back to the cached shell when offline. The shell is the
  // empty application — it renders a sign-in screen, not anyone's chart.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // A pricing/practice document (or any other successful navigation) is not the
          // home shell. Do not serve it later at the wrong address, including offline.
          if (mayCache(request) && response.ok && !response.redirected && response.type === 'basic') {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put(SHELL, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(() => {
          if (/^\/(pricing|practice)\/?$/.test(new URL(request.url).pathname)) {
            return new Response('This page needs a connection. Reconnect and reload.', {
              status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
            });
          }
          return caches.match(SHELL).then((cached) => cached ?? Response.error());
        }),
    );
    return;
  }

  if (!mayCache(request)) return; // Untouched: straight to the network.

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        // Only a clean, basic (same-origin, non-opaque) 200 is stored. An
        // opaque response has an unreadable status, so caching one means
        // caching an error and serving it back as though it were the asset.
        if (response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => undefined);
        }
        return response;
      });
    }),
  );
});

/**
 * Lets the app drop everything at sign-out.
 *
 * Nothing here should hold patient data by construction, but sign-out is the
 * moment a shared workstation changes hands, and "by construction" is a claim
 * that should not be the only thing standing between one clinician's session
 * and the next.
 */
self.addEventListener('message', (event) => {
  // Only this app's own pages may ask the worker to drop its caches.
  if (event.origin !== self.location.origin) return;
  if (event.data === 'clear-caches') {
    event.waitUntil(caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key)))));
  }
});
