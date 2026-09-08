// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useMicrophoneTest } from './useMicrophoneTest';

/**
 * The "Test microphone" check.
 *
 * The properties worth holding are mostly about what it does NOT do: it does
 * not send audio anywhere, it does not open an encounter recording, and it does
 * not keep the microphone a moment longer than the test itself.
 */

interface FakeTrack { stopped: boolean; stop(): void }
const tracks: FakeTrack[] = [];
let contexts: Array<{ closed: boolean }> = [];
/** The amplitude the fake analyser reports, so tests can be loud or silent. */
let amplitude = 0;

function newTrack(): FakeTrack {
  const track: FakeTrack = { stopped: false, stop() { this.stopped = true; } };
  tracks.push(track);
  return track;
}

function installAudio(getUserMedia?: ReturnType<typeof vi.fn>) {
  const gum = getUserMedia ?? vi.fn(async () => ({ getTracks: () => [newTrack()] }));
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: gum },
  });

  (globalThis as unknown as { AudioContext: unknown }).AudioContext = function () {
    const ctx = {
      closed: false,
      createMediaStreamSource: () => ({ connect: () => {}, disconnect: () => {} }),
      createAnalyser: () => ({
        fftSize: 2048,
        connect: () => {},
        disconnect: () => {},
        getFloatTimeDomainData: (out: Float32Array) => out.fill(amplitude),
      }),
      close: async function () { this.closed = true; },
    };
    contexts.push(ctx);
    return ctx;
  };
  return gum;
}

beforeEach(() => {
  tracks.length = 0;
  contexts = [];
  amplitude = 0.4;
  // jsdom drives rAF off timers; a plain callback keeps the meter turning
  // without the test depending on frame scheduling.
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 16) as unknown as number);
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useMicrophoneTest', () => {
  it('measures the input without sending it anywhere', async () => {
    // No network at all. A clinician checking a headset before a visit must not
    // be shipping audio to a model, or opening an encounter recording, to find
    // out whether the headset works.
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    installAudio();
    const { result } = renderHook(() => useMicrophoneTest(null));

    await act(async () => { await result.current.start(); });
    await waitFor(() => expect(result.current.level).toBeGreaterThan(0));

    expect(result.current.testing).toBe(true);
    expect(result.current.peak).toBeGreaterThan(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('opens the device that was chosen', async () => {
    installAudio();
    const gum = installAudio();
    const { result } = renderHook(() => useMicrophoneTest('headset-1'));

    await act(async () => { await result.current.start(); });

    expect(gum).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'headset-1' } } });
  });

  it('releases the microphone when the test is stopped', async () => {
    installAudio();
    const { result } = renderHook(() => useMicrophoneTest(null));

    await act(async () => { await result.current.start(); });
    act(() => { result.current.stop(); });

    expect(result.current.testing).toBe(false);
    expect(tracks[0].stopped).toBe(true);
    expect(contexts[0].closed).toBe(true);
  });

  it('releases the microphone when the screen closes mid-test', async () => {
    // Without this the browser's recording indicator stays lit after the panel
    // is gone, with nothing left on screen to turn it off.
    installAudio();
    const { result, unmount } = renderHook(() => useMicrophoneTest(null));

    await act(async () => { await result.current.start(); });
    unmount();

    expect(tracks[0].stopped).toBe(true);
  });

  it('releases a microphone granted after the test was stopped', async () => {
    // A permission prompt can sit open indefinitely. If it is granted after
    // Stop, nothing else would ever release the device it hands back.
    let release: ((s: unknown) => void) | null = null;
    const track = newTrack();
    installAudio(vi.fn(() => new Promise((resolve) => { release = resolve as (s: unknown) => void; })));
    const { result } = renderHook(() => useMicrophoneTest(null));

    act(() => { void result.current.start(); });
    act(() => { result.current.stop(); });
    await act(async () => { release!({ getTracks: () => [track] }); });

    expect(track.stopped).toBe(true);
    expect(result.current.testing).toBe(false);
  });

  it('tells permission denial apart from a missing device', async () => {
    installAudio(vi.fn(async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); }));
    const { result: denied } = renderHook(() => useMicrophoneTest(null));
    await act(async () => { await denied.current.start(); });
    expect(denied.current.failure).toBe('permission-denied');
    expect(denied.current.error).toMatch(/browser settings/i);

    installAudio(vi.fn(async () => { throw Object.assign(new Error('x'), { name: 'NotReadableError' }); }));
    const { result: busy } = renderHook(() => useMicrophoneTest(null));
    await act(async () => { await busy.current.start(); });
    expect(busy.current.failure).toBe('device-in-use');
    expect(busy.current.error).toMatch(/another application/i);
  });

  it('reports no input only after silence has persisted', async () => {
    // A pause for breath is not a broken microphone, so the report waits — and
    // it is retracted by any sound at all, because a level meter that latches
    // on the first quiet second is a meter nobody believes.
    installAudio();
    amplitude = 0;
    const { result } = renderHook(() => useMicrophoneTest(null));

    await act(async () => { await result.current.start(); });
    expect(result.current.noInputDetected).toBe(false);

    await waitFor(() => expect(result.current.noInputDetected).toBe(true), { timeout: 5_000 });

    amplitude = 0.4;
    await waitFor(() => expect(result.current.noInputDetected).toBe(false));
  });

  it('does not open a second stream while the permission prompt is still open', async () => {
    // The window the stream-based guard misses: nothing is held yet, so a
    // second press would ask again and light the recording indicator twice.
    installAudio();
    const gum = installAudio(vi.fn(() => new Promise(() => {})));
    const { result } = renderHook(() => useMicrophoneTest(null));

    act(() => { void result.current.start(); });
    act(() => { void result.current.start(); });

    expect(gum).toHaveBeenCalledTimes(1);
  });

  it('lets the test be started again after it was stopped mid-prompt', async () => {
    // Stop during an unanswered prompt must not wedge the button.
    installAudio();
    const gum = installAudio();
    const { result } = renderHook(() => useMicrophoneTest(null));

    act(() => { void result.current.start(); });
    act(() => { result.current.stop(); });
    await act(async () => { await result.current.start(); });

    expect(result.current.testing).toBe(true);
    expect(gum).toHaveBeenCalledTimes(2);
  });

  it('does not open a second stream when start is pressed twice', async () => {
    installAudio();
    const gum = installAudio();
    const { result } = renderHook(() => useMicrophoneTest(null));

    await act(async () => { await result.current.start(); });
    await act(async () => { await result.current.start(); });

    expect(gum).toHaveBeenCalledTimes(1);
  });
});
