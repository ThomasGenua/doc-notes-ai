import { unsavedWork } from './unsavedWork';

// Booleans/callbacks only, never a draft, recording or patient ID.
const blockers = new Set<() => boolean>();
const listeners = new Set<() => void>();
let chunkUnavailable = false;
export function reloadBlocked(): boolean {
  return [...blockers].some(blocked => { try { return blocked(); } catch { return true; } });
}
export const updateSnapshot = () => `${chunkUnavailable}:${reloadBlocked()}`;
export function notifyUpdateSafety(): void { listeners.forEach(listener => listener()); }
export function subscribeUpdateSafety(listener: () => void): () => void {
  listeners.add(listener); return () => { listeners.delete(listener); };
}
export function registerReloadBlocker(blocked: () => boolean): () => void {
  blockers.add(blocked); notifyUpdateSafety();
  return () => { blockers.delete(blocked); notifyUpdateSafety(); };
}
export function markChunkUnavailable(): void { chunkUnavailable = true; notifyUpdateSafety(); }
let pending: Promise<boolean> | null = null;
/** Explicit user action only. Recheck audio after the asynchronous save dialog. */
export function requestSafeReload(reload = () => window.location.reload()): Promise<boolean> {
  if (reloadBlocked()) return Promise.resolve(false);
  if (pending) return pending;
  let reloaded = false;
  pending = unsavedWork.request(() => {
    if (reloadBlocked()) return;
    reloaded = true; reload();
  }).then(allowed => allowed && reloaded).finally(() => { pending = null; });
  return pending;
}
