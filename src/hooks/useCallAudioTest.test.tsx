// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const capture = vi.hoisted(() => ({ acquire: vi.fn(), connect: vi.fn() }));
vi.mock('@/lib/captureSources', () => ({ acquireCaptureSources: capture.acquire, connectTelehealthAudio: capture.connect }));
import { useCallAudioTest } from './useCallAudioTest';
let stopped = vi.fn<() => void>(), closed = vi.fn<() => Promise<void>>(), disconnected = vi.fn<() => void>();
let tracks: Array<{ onended: (() => void) | null }>;
let sources: { stop: () => void; microphone: { getTracks: () => typeof tracks }; call: { getTracks: () => typeof tracks } };
beforeEach(() => {
  vi.useFakeTimers(); tracks = [{ onended: null }, { onended: null }]; stopped = vi.fn(); closed = vi.fn(async () => {}); disconnected = vi.fn();
  sources = { stop: stopped, microphone: { getTracks: () => [tracks[0]] }, call: { getTracks: () => [tracks[1]] } };
  capture.acquire.mockReset().mockResolvedValue(sources); capture.connect.mockReset().mockReturnValue(disconnected);
  vi.stubGlobal('AudioContext', class { destination = {}; createGain = () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }); resume = async () => {}; close = closed; });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
it('meters both sources locally, detects sound independently and stops after 30 seconds', async () => {
  const hook = renderHook(() => useCallAudioTest('headset', true));
  await act(async () => { await hook.result.current.start(); });
  expect(capture.acquire).toHaveBeenCalledWith('telehealth', { audio: { deviceId: { exact: 'headset' } } });
  act(() => capture.connect.mock.calls[0][3]({ microphone: 0.4, call: 0 }));
  expect(hook.result.current.heard).toEqual({ microphone: true, call: false });
  act(() => capture.connect.mock.calls[0][3]({ microphone: 0, call: 0.2 }));
  expect(hook.result.current.heard.call).toBe(true);
  act(() => vi.advanceTimersByTime(30_000));
  expect(hook.result.current.active).toBe(false); expect(stopped).toHaveBeenCalled(); expect(closed).toHaveBeenCalled(); expect(disconnected).toHaveBeenCalled();
});
it('releases a late permission result after cancel and suppresses overlapping prompts', async () => {
  let resolve!: (value: typeof sources) => void;
  capture.acquire.mockImplementation(() => new Promise(done => { resolve = done; }));
  const hook = renderHook(() => useCallAudioTest(null, true)); let pending!: Promise<void>;
  act(() => { pending = hook.result.current.start(); });
  await act(async () => { await hook.result.current.start(); }); expect(capture.acquire).toHaveBeenCalledTimes(1);
  act(() => hook.result.current.stop());
  await act(async () => { resolve(sources); await pending; });
  expect(stopped).toHaveBeenCalled(); expect(capture.connect).not.toHaveBeenCalled(); expect(hook.result.current.active).toBe(false);
});
it('stops on source loss, desktop lock, device change, recording start and unmount', async () => {
  const hook = renderHook(({ device, enabled }) => useCallAudioTest(device, enabled), { initialProps: { device: 'a', enabled: true } });
  await act(async () => { await hook.result.current.start(); });
  act(() => tracks[1].onended?.()); expect(hook.result.current.error).toBe(true); expect(hook.result.current.active).toBe(false);
  await act(async () => { await hook.result.current.start(); }); act(() => window.dispatchEvent(new Event('gptdoc:desktop-lock')));
  expect(hook.result.current.active).toBe(false);
  await act(async () => { await hook.result.current.start(); }); hook.rerender({ device: 'b', enabled: true }); expect(hook.result.current.active).toBe(false);
  await act(async () => { await hook.result.current.start(); }); hook.rerender({ device: 'b', enabled: false }); expect(hook.result.current.active).toBe(false);
  hook.unmount(); expect(stopped.mock.calls.length).toBeGreaterThanOrEqual(4);
});
it('fails visibly and cleans up if Web Audio cannot initialize', async () => {
  vi.stubGlobal('AudioContext', class { constructor() { throw Error('Unavailable'); } });
  const hook = renderHook(() => useCallAudioTest(null, true)); await act(async () => { await hook.result.current.start(); });
  expect(hook.result.current.error).toBe(true); expect(stopped).toHaveBeenCalled();
});
it('supports microphone-only checks without requesting call capture and invalidates a device/mode change', async () => {
  capture.acquire.mockResolvedValue({ ...sources, call: null });
  const hook = renderHook(({ mode }: { mode: 'microphone' | 'telehealth' }) => useCallAudioTest('mic', true, mode), { initialProps: { mode: 'microphone' } });
  await act(async () => { await hook.result.current.start(); });
  expect(capture.acquire).toHaveBeenCalledWith('microphone', { audio: { deviceId: { exact: 'mic' } } });
  act(() => capture.connect.mock.calls[0][3]({ microphone: 0.4, call: 0 }));
  expect(hook.result.current.heard.microphone).toBe(true);
  hook.rerender({ mode: 'telehealth' });
  expect(hook.result.current.active).toBe(false); expect(hook.result.current.heard.microphone).toBe(false);
});
it('keeps a live input after permission reveals its label, but stops if that input disappears', async () => {
  const enumerateDevices = vi.fn().mockResolvedValue([{ kind: 'audioinput', deviceId: 'actual-mic' }]);
  const media = Object.assign(new EventTarget(), { enumerateDevices });
  vi.stubGlobal('navigator', { mediaDevices: media });
  Object.assign(tracks[0], { getSettings: () => ({ deviceId: 'actual-mic' }) });
  const hook = renderHook(() => useCallAudioTest(null, true, 'microphone'));
  await act(async () => { await hook.result.current.start(); });
  await act(async () => { media.dispatchEvent(new Event('devicechange')); });
  expect(hook.result.current.active).toBe(true);
  enumerateDevices.mockResolvedValue([]);
  await act(async () => { media.dispatchEvent(new Event('devicechange')); });
  expect(hook.result.current.active).toBe(false); expect(hook.result.current.error).toBe(true);
});
