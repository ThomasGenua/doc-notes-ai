/** Install once: turn failed dynamic imports / chunk loads into a soft reload prompt without leaking Vite paths. */
import { markChunkUnavailable } from './updateSafety';

/** A lazily loaded chunk that could not be fetched: a network blip, or a tab older than the deployed build. */
export function isChunkLoadFailure(reason: unknown): boolean {
  const message = reason instanceof Error ? reason.message : String(reason ?? '');
  return /Failed to fetch dynamically imported module|Loading chunk|ChunkLoadError|Importing a module script failed/i.test(message);
}

export function installClientFaultShield(): void {
  if (typeof window === 'undefined') return;
  const flag = '__gptdoc_fault_shield__';
  if ((window as unknown as Record<string, boolean>)[flag]) return;
  (window as unknown as Record<string, boolean>)[flag] = true;

  window.addEventListener('unhandledrejection', (event) => {
    if (!isChunkLoadFailure(event.reason)) return;
    event.preventDefault();
    console.error('Chunk load failure');
    // Never automatically replace a page holding a recording or unsaved draft.
    markChunkUnavailable();
  });

  window.addEventListener('error', (event) => {
    if (!isChunkLoadFailure(event.error ?? event.message)) return;
    event.preventDefault();
    console.error('Script load failure');
    markChunkUnavailable();
  });
}
