/** Install once: turn failed dynamic imports / chunk loads into a soft reload prompt without leaking Vite paths. */
const RELOAD_KEY = 'gptdoc_busy_reload';
const RELOAD_WINDOW_MS = 60_000;

/** A lazily loaded chunk that could not be fetched: a network blip, or a tab older than the deployed build. */
export function isChunkLoadFailure(reason: unknown): boolean {
  const message = reason instanceof Error ? reason.message : String(reason ?? '');
  return /Failed to fetch dynamically imported module|Loading chunk|ChunkLoadError|Importing a module script failed/i.test(message);
}

/**
 * Reloads the page so it fetches the current build's chunks. At most once a
 * minute: a chunk that fails again straight after a reload is not fixed by
 * another one, and the caller's error stays on screen instead of a loop.
 * Without session storage there is no way to tell, so it does not reload.
 * Returns whether it reloaded.
 */
export function reloadForCurrentBuild(reload: () => void = () => window.location.reload()): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < RELOAD_WINDOW_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return false;
  }
  reload();
  return true;
}

export function installClientFaultShield(): void {
  if (typeof window === 'undefined') return;
  const flag = '__gptdoc_fault_shield__';
  if ((window as unknown as Record<string, boolean>)[flag]) return;
  (window as unknown as Record<string, boolean>)[flag] = true;

  window.addEventListener('unhandledrejection', (event) => {
    if (!isChunkLoadFailure(event.reason)) return;
    event.preventDefault();
    console.error('Chunk load failure (hidden from UI)', event.reason);
    // Soft recovery: full reload clears stale Vite module URLs after a restart.
    reloadForCurrentBuild();
  });

  window.addEventListener('error', (event) => {
    if (!isChunkLoadFailure(event.error ?? event.message)) return;
    event.preventDefault();
    console.error('Script load failure (hidden from UI)', event.error ?? event.message);
    reloadForCurrentBuild();
  });
}
