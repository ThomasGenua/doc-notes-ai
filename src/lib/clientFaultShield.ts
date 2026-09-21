/** Install once: turn failed dynamic imports / chunk loads into a soft reload prompt without leaking Vite paths. */
export function installClientFaultShield(): void {
  if (typeof window === 'undefined') return;
  const flag = '__gptdoc_fault_shield__';
  if ((window as unknown as Record<string, boolean>)[flag]) return;
  (window as unknown as Record<string, boolean>)[flag] = true;

  const isChunkFailure = (reason: unknown): boolean => {
    const message = reason instanceof Error ? reason.message : String(reason ?? '');
    return /Failed to fetch dynamically imported module|Loading chunk|ChunkLoadError|Importing a module script failed/i.test(message);
  };

  window.addEventListener('unhandledrejection', (event) => {
    if (!isChunkFailure(event.reason)) return;
    event.preventDefault();
    console.error('Chunk load failure (hidden from UI)', event.reason);
    // Soft recovery: full reload clears stale Vite module URLs after a restart.
    try {
      sessionStorage.setItem('gptdoc_busy_reload', '1');
    } catch { /* ignore */ }
    window.location.reload();
  });

  window.addEventListener('error', (event) => {
    if (!isChunkFailure(event.error ?? event.message)) return;
    event.preventDefault();
    console.error('Script load failure (hidden from UI)', event.error ?? event.message);
    try {
      sessionStorage.setItem('gptdoc_busy_reload', '1');
    } catch { /* ignore */ }
    window.location.reload();
  });
}
