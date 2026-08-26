// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));

const transcribeAudio = vi.fn();
vi.mock('@/lib/api/client', () => ({
  transcribeAudio: (...args: unknown[]) => transcribeAudio(...args),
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
  onresult?: (e: unknown) => void;
} | null = null;
/** The ScriptProcessorNode the hook attached, so tests can feed it samples. */
let processor: { onaudioprocess: ((e: unknown) => void) | null } | null = null;

/** Drives the hook's capture callback with `seconds` of silence. */
function feedAudio(seconds: number) {
  const samples = new Float32Array(48_000 * seconds);
  processor?.onaudioprocess?.({ inputBuffer: { getChannelData: () => samples } });
}

/** Shapes a SpeechRecognition result list the way the hook reads it. */
function recognitionResult(text: string, isFinal: boolean) {
  const alternative = { transcript: text, confidence: 1 };
  const entry = { isFinal, length: 1, 0: alternative, item: () => alternative };
  return {
    resultIndex: 0,
    results: { length: 1, 0: entry, item: () => entry },
  };
}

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
      createScriptProcessor: () => {
        const node = { onaudioprocess: null, connect: () => {}, disconnect: () => {} };
        processor = node;
        return node;
      },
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
  processor = null;
  transcribeAudio.mockReset();
  transcribeAudio.mockResolvedValue({ data: { text: 'server transcript' }, error: null });
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).SpeechRecognition;
  delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
  delete (globalThis as unknown as Record<string, unknown>).AudioContext;
  vi.clearAllMocks();
});

/**
 * Browser recognition as the authoritative transcript. This is now opt-in: the
 * chat box and the vitals form ask for it because they dictate into a field the
 * clinician reads back immediately, and a server round trip per field would be
 * worse than the accuracy is worth.
 */
describe('useVoiceDictation — authoritative: browser', () => {
  beforeEach(() => installSpeechRecognition());

  // Named as a hook so the rules-of-hooks lint can see what it is: a hook
  // wrapper for renderHook, not an event handler.
  const useBrowserDictation = () => useVoiceDictation({ authoritative: 'browser' });

  it('does not open a capture graph when the caller does not want the audio', async () => {
    // Opening a second microphone stream and buffering audio for a form field
    // that offers no way to save a recording would be a regression.
    const getUserMedia = installAudio();
    const { result } = renderHook(useBrowserDictation);

    await act(async () => { await result.current.startListening(); });

    expect(result.current.mode).toBe('browser');
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(result.current.isListening).toBe(true);
  });

  it('puts recognition text straight into the transcript', async () => {
    installAudio();
    const { result } = renderHook(useBrowserDictation);
    await act(async () => { await result.current.startListening(); });

    act(() => { recognition!.onresult?.(recognitionResult('blood pressure 140 over 90', true)); });

    expect(result.current.transcript).toBe('blood pressure 140 over 90');
    expect(result.current.previewTranscript).toBe('');
  });

  it('captures and retains a recording when asked to', async () => {
    const getUserMedia = installAudio();
    const { result } = renderHook(() =>
      useVoiceDictation({ retainAudio: true, authoritative: 'browser' }),
    );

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
    const { result } = renderHook(() => useVoiceDictation({ retainAudio: true, authoritative: 'browser' }));

    await act(async () => { await result.current.startListening(); });
    expect(tracks[0].stopped).toBe(false);

    act(() => { recognition!.onend?.(); });

    await waitFor(() => expect(tracks[0].stopped).toBe(true));
    expect(result.current.isListening).toBe(false);
  });

  it('releases the microphone when recognition errors', async () => {
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ retainAudio: true, authoritative: 'browser' }));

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
    const { result } = renderHook(() => useVoiceDictation({ retainAudio: true, authoritative: 'browser' }));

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
    const { result } = renderHook(() => useVoiceDictation({ retainAudio: true, authoritative: 'browser' }));

    await act(async () => { await result.current.startListening(); });

    expect(result.current.isListening).toBe(true);
    expect(result.current.audio).toBeNull();
  });

  it('releases the microphone on unmount', async () => {
    installAudio();
    const { result, unmount } = renderHook(() => useVoiceDictation({ retainAudio: true, authoritative: 'browser' }));
    await act(async () => { await result.current.startListening(); });

    unmount();

    await waitFor(() => expect(tracks[0].stopped).toBe(true));
  });
});

/**
 * The default, and the one the ambient scribe and the note editor use: the
 * server transcript is the note's source, and browser recognition — where the
 * browser has it at all — runs only so the clinician can see words appearing.
 *
 * The invariant underneath every test here is that nothing the browser heard
 * can end up in a clinical note. It used to be the note, on Chrome and Edge
 * only, which is why note accuracy silently depended on the browser.
 */
describe('useVoiceDictation — authoritative: server, with a live preview', () => {
  beforeEach(() => installSpeechRecognition());

  it('records and previews at the same time', async () => {
    const getUserMedia = installAudio();
    const { result } = renderHook(() => useVoiceDictation());

    await act(async () => { await result.current.startListening(); });

    expect(result.current.mode).toBe('server');
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(recognition!.started).toBe(true);
  });

  it('keeps recognition text out of the transcript', async () => {
    // The whole point. Browser text is a preview; the note is generated from
    // `transcript`, which only ever holds what the server returned.
    installAudio();
    const { result } = renderHook(() => useVoiceDictation());
    await act(async () => { await result.current.startListening(); });

    act(() => { recognition!.onresult?.(recognitionResult('amoxicillin 500 milligrams', true)); });

    expect(result.current.transcript).toBe('');
    expect(result.current.previewTranscript).toBe('amoxicillin 500 milligrams');
    // Callers that just want text still see it.
    expect(result.current.fullTranscript).toContain('amoxicillin 500 milligrams');
  });

  it('does not stop recording when recognition ends on its own', async () => {
    // Chrome ends recognition after a silence. In preview mode that must not
    // end the consultation recording — and it restarts, because words simply
    // ceasing to appear mid-encounter reads exactly like a failed recording.
    installAudio();
    const { result } = renderHook(() => useVoiceDictation());
    await act(async () => { await result.current.startListening(); });

    act(() => { recognition!.onend?.(); });

    expect(result.current.isListening).toBe(true);
    expect(tracks[0].stopped).toBe(false);
    expect(recognition!.started).toBe(true);
  });

  it('does not report a preview failure as a dictation failure', async () => {
    // The recording is still running and will still be transcribed. Saying
    // "voice recognition error" would tell the clinician their consultation
    // was not being captured when it was.
    installAudio();
    const { result } = renderHook(() => useVoiceDictation());
    await act(async () => { await result.current.startListening(); });

    act(() => { recognition!.onerror?.({ error: 'network' }); });

    expect(result.current.error).toBeNull();
    expect(result.current.isListening).toBe(true);
  });

  it('replaces the preview with the server transcript on stop', async () => {
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ patientId: 'pat-1' }));
    await act(async () => { await result.current.startListening(); });

    act(() => { recognition!.onresult?.(recognitionResult('amoxil 500', true)); });
    act(() => { feedAudio(1); });

    await act(async () => { result.current.stopListening(); });

    await waitFor(() => expect(result.current.transcript).toBe('server transcript'));
    // Not merged with the preview: the same speech would appear twice, once as
    // the browser heard it and once as the server did.
    expect(result.current.previewTranscript).toBe('');
    expect(result.current.fullTranscript).toBe('server transcript');
  });

  it('sends the patient with the audio so the disclosure names them', async () => {
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ patientId: 'pat-1' }));
    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(1); });

    await act(async () => { result.current.stopListening(); });

    await waitFor(() => expect(transcribeAudio).toHaveBeenCalled());
    expect(transcribeAudio.mock.calls[0][2]).toBe('pat-1');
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
