// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));

const { useVoiceDictation } = await import('./useVoiceDictation');

/**
 * Stubs for the Web Audio and SpeechRecognition surfaces the hook drives.
 *
 * `stopped` is what most of these tests actually assert on: whether the
 * microphone track was released. A capture graph left open after dictation
 * ends is a live microphone the clinician believes is off, which matters more
 * than anything else this hook does.
 */
const tracks: Array<{ stopped: boolean }> = [];
let contexts: Array<{ closed: boolean; sampleRate: number }> = [];
let recognition: {
  started: boolean;
  onstart?: () => void;
  onend?: () => void;
  onerror?: (e: { error: string }) => void;
} | null = null;

function installSpeechRecognition() {
  class FakeRecognition {
    continuous = false;
    interimResults = false;
    lang = '';
    onresult: unknown = null;
    onerror: ((e: { error: string }) => void) | null = null;
    onend: (() => void) | null = null;
    onstart: (() => void) | null = null;
    started = false;
    start() { this.started = true; this.onstart?.(); }
    stop() { this.started = false; this.onend?.(); }
    abort() { this.started = false; }
    addEventListener() {}
    removeEventListener() {}
    dispatchEvent() { return true; }
  }
  // The hook constructs one instance on mount; capture it for the tests.
  (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition = function () {
    const instance = new FakeRecognition();
    recognition = instance as unknown as typeof recognition;
    return instance;
  };
}

function installAudio(getUserMedia = vi.fn()) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: getUserMedia.getMockImplementation()
        ? getUserMedia
        : getUserMedia.mockImplementation(async () => {
            const track = { stopped: false, stop() { this.stopped = true; } };
            tracks.push(track);
            return { getTracks: () => [track] };
          }),
    },
  });

  (globalThis as unknown as { AudioContext: unknown }).AudioContext = function () {
    const ctx = {
      closed: false,
      sampleRate: 48_000,
      destination: {},
      createMediaStreamSource: () => ({ connect: () => {}, disconnect: () => {} }),
      createScriptProcessor: () => ({
        onaudioprocess: null,
        connect: () => {},
        disconnect: () => {},
      }),
      createGain: () => ({ gain: { value: 1 }, connect: () => {}, disconnect: () => {} }),
      close: async function () { this.closed = true; },
    };
    contexts.push(ctx);
    return ctx;
  };
  return getUserMedia;
}

beforeEach(() => {
  tracks.length = 0;
  contexts = [];
  recognition = null;
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).SpeechRecognition;
  delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
  delete (globalThis as unknown as Record<string, unknown>).AudioContext;
  vi.clearAllMocks();
});

describe('useVoiceDictation — browser recognition available', () => {
  beforeEach(() => installSpeechRecognition());

  it('does not open a capture graph when the caller does not want the audio', async () => {
    // The chat box, vitals form and note editor all dictate short fields and
    // offer no way to save a recording. Opening a second microphone stream and
    // buffering audio for them would be a regression, not a feature.
    const getUserMedia = installAudio();
    const { result } = renderHook(() => useVoiceDictation());

    await act(async () => { await result.current.startListening(); });

    expect(result.current.mode).toBe('browser');
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(result.current.isListening).toBe(true);
  });

  it('captures and retains a recording when asked to', async () => {
    const getUserMedia = installAudio();
    const { result } = renderHook(() => useVoiceDictation({ retainAudio: true }));

    await act(async () => { await result.current.startListening(); });
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    act(() => { result.current.stopListening(); });

    // No samples were pushed by the stub, so there is nothing to retain — the
    // point here is that the graph was opened and then released.
    await waitFor(() => expect(tracks[0].stopped).toBe(true));
    expect(contexts[0].closed).toBe(true);
  });

  it('releases the microphone when recognition ends on its own', async () => {
    // Chrome ends recognition after a silence even with continuous = true, and
    // an error ends it too. Neither path runs stopListening, so without the
    // teardown effect the microphone stays open for the rest of the session.
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ retainAudio: true }));

    await act(async () => { await result.current.startListening(); });
    expect(tracks[0].stopped).toBe(false);

    act(() => { recognition!.onend?.(); });

    await waitFor(() => expect(tracks[0].stopped).toBe(true));
    expect(result.current.isListening).toBe(false);
  });

  it('releases the microphone when recognition errors', async () => {
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ retainAudio: true }));

    await act(async () => { await result.current.startListening(); });
    act(() => { recognition!.onerror?.({ error: 'not-allowed' }); });

    await waitFor(() => expect(tracks[0].stopped).toBe(true));
    expect(result.current.error).toMatch(/microphone access is blocked/i);
  });

  it('does not open a second stream when start is pressed twice', async () => {
    // isListening only becomes true once recognition reports it, which is
    // after the permission prompt resolves. A second click inside that window
    // would otherwise orphan the first capture graph and leak its stream.
    const getUserMedia = installAudio();
    const { result } = renderHook(() => useVoiceDictation({ retainAudio: true }));

    await act(async () => {
      await Promise.all([result.current.startListening(), result.current.startListening()]);
    });

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(tracks).toHaveLength(1);
  });

  it('still dictates when the microphone cannot be captured', async () => {
    // Recognition holds its own microphone permission. If our parallel capture
    // fails, losing the recording is acceptable; losing dictation is not.
    const denied = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    installAudio(denied);
    const { result } = renderHook(() => useVoiceDictation({ retainAudio: true }));

    await act(async () => { await result.current.startListening(); });

    expect(result.current.isListening).toBe(true);
    expect(result.current.audio).toBeNull();
  });

  it('releases the microphone on unmount', async () => {
    installAudio();
    const { result, unmount } = renderHook(() => useVoiceDictation({ retainAudio: true }));
    await act(async () => { await result.current.startListening(); });

    unmount();

    await waitFor(() => expect(tracks[0].stopped).toBe(true));
  });
});

describe('useVoiceDictation — no browser recognition', () => {
  it('records regardless of retainAudio, because the recording is the input', async () => {
    // Firefox and iOS Safari have no SpeechRecognition. There the audio is
    // what gets transcribed, so capture is not optional.
    const getUserMedia = installAudio();
    const { result } = renderHook(() => useVoiceDictation());

    expect(result.current.mode).toBe('server');
    await act(async () => { await result.current.startListening(); });

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(result.current.isListening).toBe(true);
  });

  it('reports a blocked microphone as fatal', async () => {
    const denied = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    installAudio(denied);
    const { result } = renderHook(() => useVoiceDictation());

    await act(async () => { await result.current.startListening(); });

    expect(result.current.isListening).toBe(false);
    expect(result.current.error).toMatch(/microphone access is needed/i);
  });

  it('reports dictation as supported everywhere', async () => {
    installAudio();
    const { result } = renderHook(() => useVoiceDictation());
    // The hook used to tell Firefox and iOS users dictation was unavailable.
    expect(result.current.isSupported).toBe(true);
    expect(result.current.browserSupported).toBe(false);
  });
});
