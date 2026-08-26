/**
 * Registers the service worker that makes the app installable.
 *
 * Only in a production build, and only over a secure context. In dev the worker
 * would serve a stale shell over Vite's HMR and produce the sort of "my change
 * did not appear" confusion that ends with someone disabling the feature.
 *
 * The worker itself (public/sw.js) caches only content-hashed build assets and
 * the empty app shell — never an API response. See the comment at the top of
 * that file for why that is an allowlist rather than a denylist.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  // Service workers require HTTPS, with localhost exempted for development.
  if (!window.isSecureContext) return;

  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch((err) => {
      // Not fatal: the app works exactly as before without it, only without
      // the install prompt. Worth a line in the console, not a screen.
      console.warn('service worker registration failed', err);
    });
  });
}

/**
 * Drops anything the worker has cached.
 *
 * Called at sign-out beside clearPhiBrowserStorage. Nothing in CacheStorage
 * should hold patient data by construction, but sign-out is the moment a shared
 * workstation changes hands, and "by construction" should not be the only thing
 * between one clinician's session and the next.
 */
export function clearServiceWorkerCaches(): void {
  try {
    navigator.serviceWorker?.controller?.postMessage('clear-caches');
  } catch {
    // No worker, or messaging refused. The purge is defence in depth; failing
    // it must not stop a sign-out.
  }
}
