import { afterEach, expect, it, vi } from 'vitest';
import { unsavedWork } from './unsavedWork';
import { registerReloadBlocker, requestSafeReload, markChunkUnavailable, updateSnapshot } from './updateSafety';
afterEach(() => unsavedWork.abandon());
it('never reloads automatically on a chunk failure', () => {
  markChunkUnavailable(); expect(updateSnapshot()).toBe('true:false');
});
it('blocks recording, paused audio and in-flight work before opening a save decision', async () => {
  const reload = vi.fn(), release = registerReloadBlocker(() => true);
  expect(await requestSafeReload(reload)).toBe(false); expect(reload).not.toHaveBeenCalled();
  release(); expect(await requestSafeReload(reload)).toBe(true); expect(reload).toHaveBeenCalledOnce();
});
it('waits for successful saving, coalesces clicks and preserves failed saves', async () => {
  const reload = vi.fn(); let dirty = true, succeeds = false;
  const remove = unsavedWork.register({ dirty: () => dirty, save: async () => { if (succeeds) dirty = false; return succeeds; }, discard: async () => { dirty = false; } });
  const request = requestSafeReload(reload); expect(requestSafeReload(reload)).toBe(request);
  await unsavedWork.decide('save'); expect(reload).not.toHaveBeenCalled();
  succeeds = true; await unsavedWork.decide('save'); expect(await request).toBe(true);
  expect(reload).toHaveBeenCalledOnce(); remove();
});
it('rechecks capture after asynchronous saving and respects Stay', async () => {
  const reload = vi.fn(); let dirty = true, capturing = false;
  const release = registerReloadBlocker(() => capturing);
  const remove = unsavedWork.register({ dirty: () => dirty, save: async () => { dirty = false; capturing = true; return true; }, discard: async () => { dirty = false; } });
  const first = requestSafeReload(reload); await unsavedWork.decide('stay'); expect(await first).toBe(false);
  const second = requestSafeReload(reload); await unsavedWork.decide('save'); expect(await second).toBe(false);
  expect(reload).not.toHaveBeenCalled(); remove(); release();
});
it('allows an explicitly discarded draft but does not discard on its own', async () => {
  let dirty = true; const reload = vi.fn(), discard = vi.fn(async () => { dirty = false; });
  const remove = unsavedWork.register({ dirty: () => dirty, save: async () => false, discard });
  const request = requestSafeReload(reload); expect(discard).not.toHaveBeenCalled();
  await unsavedWork.decide('discard'); expect(await request).toBe(true); remove();
});
