// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

const transcribeAudio = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { auth: { getSession: async () => ({ data: { session: null } }) } },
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
  // This project does not enable vitest globals, so Testing Library never
  // registers its own auto-cleanup and every hook rendered in this file stayed
  // mounted for the rest of the run. That was invisible until the hook began
  // attaching a beforeunload listener: the listeners from earlier tests were
  // still on window, and a later test asserting that the tab closes freely saw
  // a previous test's recording answer for it.
  cleanup();
  delete (window as unknown as Record<string, unknown>).SpeechRecognition;
  delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
  delete (globalThis as unknown as Record<string, unknown>).AudioContext;
  vi.clearAllMocks();
});

describe('paired microphone capture',()=>{
  it('uses only the explicit remote stream and stops sharing on pause',async()=>{
    installSpeechRecognition();const local=installAudio(),stop=vi.fn();
    const track={stop:vi.fn(),onended:null},stream={getTracks:()=>[track]} as unknown as MediaStream;
    const acquire=vi.fn(async()=>({microphone:stream,call:null,stop}));
    const {result}=renderHook(()=>useVoiceDictation({remoteMicrophone:acquire,authoritative:'browser',browserPreview:true,aiConsent:true,patientId:'synthetic'}));
    await act(async()=>{await result.current.startListening();});
    expect(result.current.mode).toBe('server');expect(local).not.toHaveBeenCalled();expect(acquire).toHaveBeenCalledOnce();expect(recognition?.started).toBe(false);
    act(()=>feedAudio(1));await act(async()=>{await result.current.pauseListening();});expect(stop).toHaveBeenCalled();expect(result.current.recordingState).toBe('paused');
  });
  it('does not fall back to a local microphone when pairing is unavailable',async()=>{
    const local=installAudio(),remote=vi.fn(async()=>{throw Error('Pair again.');});
    const {result}=renderHook(()=>useVoiceDictation({remoteMicrophone:remote,aiConsent:true,patientId:'synthetic'}));
    await act(async()=>{await result.current.startListening();});expect(local).not.toHaveBeenCalled();expect(result.current.isListening).toBe(false);expect(result.current.error).toBeTruthy();
  });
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
    const { result } = renderHook(() => useVoiceDictation({ browserPreview: true }));

    await act(async () => { await result.current.startListening(); });

    expect(result.current.mode).toBe('server');
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(recognition!.started).toBe(true);
  });

  it('keeps recognition text out of the transcript', async () => {
    // The whole point. Browser text is a preview; the note is generated from
    // `transcript`, which only ever holds what the server returned.
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ browserPreview: true }));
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
    const { result } = renderHook(() => useVoiceDictation({ browserPreview: true }));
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
    const { result } = renderHook(() => useVoiceDictation({ browserPreview: true }));
    await act(async () => { await result.current.startListening(); });

    act(() => { recognition!.onerror?.({ error: 'network' }); });

    expect(result.current.error).toBeNull();
    expect(result.current.isListening).toBe(true);
  });

  it('replaces the preview with the server transcript on stop', async () => {
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ patientId: 'pat-1', browserPreview: true }));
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

  it('does not start the browser speech service unless the caller opts in', async () => {
    // Chrome and Edge stream the microphone to the browser vendor's speech
    // service. The AI consent does not cover that, so the default is off.
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ patientId: 'pat-1' }));
    await act(async () => { await result.current.startListening(); });

    expect(result.current.isRecording).toBe(true);
    expect(recognition!.started).toBe(false);
    act(() => { recognition!.onend?.(); });
    expect(recognition!.started).toBe(false);
  });

  it('does not start it on resume either', async () => {
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ patientId: 'pat-1' }));
    await act(async () => { await result.current.startListening(); });
    act(() => { result.current.pauseListening(); });
    await waitFor(() => expect(result.current.recordingState).toBe('paused'));
    await act(async () => { await result.current.resumeListening(); });

    expect(result.current.isRecording).toBe(true);
    expect(recognition!.started).toBe(false);
  });

  it('stops sending audio to the speech service the moment the preview is switched off', async () => {
    installAudio();
    const { result, rerender } = renderHook(({ on }) => useVoiceDictation({ patientId: 'pat-1', browserPreview: on }), { initialProps: { on: true } });
    await act(async () => { await result.current.startListening(); });
    expect(recognition!.started).toBe(true);

    rerender({ on: false });

    expect(recognition!.started).toBe(false);
    // The recording itself carries on; only the preview is gone, and a late
    // end event must not bring it back.
    expect(result.current.isRecording).toBe(true);
    act(() => { recognition!.onend?.(); });
    expect(recognition!.started).toBe(false);
    expect(result.current.isRecording).toBe(true);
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

  /**
   * A failed upload used to end the encounter. The captured samples lived in a
   * local variable inside the stop handler, so the moment the request threw
   * they were unreachable — and a consultation that has already happened
   * cannot be recorded again. These assert that the audio outlives the failure
   * and that retrying sends the same bytes, not an empty request.
   */
  it('keeps the recording when transcription fails, and sends it again on retry', async () => {
    transcribeAudio.mockRejectedValueOnce(new Error('network down'));
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ patientId: 'pat-1' }));
    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(1); });

    await act(async () => { result.current.stopListening(); });

    await waitFor(() => expect(result.current.canRetryTranscription).toBe(true));
    expect(result.current.transcript).toBe('');

    const firstBlob = transcribeAudio.mock.calls[0][0];
    await act(async () => { result.current.retryTranscription(); });

    await waitFor(() => expect(result.current.transcript).toBe('server transcript'));
    expect(transcribeAudio).toHaveBeenCalledTimes(2);
    // The same audio, not a fresh empty recording: a retry that uploaded
    // nothing would still "succeed" and would be worse than the failure.
    expect((transcribeAudio.mock.calls[1][0] as Blob).size).toBe((firstBlob as Blob).size);
    expect(result.current.canRetryTranscription).toBe(false);
  });

  it('keeps the recording when the session has expired, so signing in rescues it', async () => {
    transcribeAudio.mockResolvedValueOnce({ data: null, error: { status: 401, message: 'expired' } });
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ patientId: 'pat-1' }));
    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(1); });

    await act(async () => { result.current.stopListening(); });

    await waitFor(() => expect(result.current.canRetryTranscription).toBe(true));
    expect(result.current.error).toMatch(/sign in again/i);
  });

  it('keeps the recording when a retry fails too, so it can be tried once more', async () => {
    transcribeAudio.mockRejectedValueOnce(new Error('still down'));
    transcribeAudio.mockRejectedValueOnce(new Error('still down'));
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ patientId: 'pat-1' }));
    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(1); });

    await act(async () => { result.current.stopListening(); });
    await waitFor(() => expect(result.current.canRetryTranscription).toBe(true));

    await act(async () => { result.current.retryTranscription(); });

    await waitFor(() => expect(transcribeAudio).toHaveBeenCalledTimes(2));
    expect(result.current.canRetryTranscription).toBe(true);
  });

  it('does not hold a recording after a transcription that worked', async () => {
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ patientId: 'pat-1' }));
    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(1); });

    await act(async () => { result.current.stopListening(); });

    await waitFor(() => expect(result.current.transcript).toBe('server transcript'));
    expect(result.current.canRetryTranscription).toBe(false);
  });

  it('reports a rescued encounter distinctly from the failure it followed', async () => {
    transcribeAudio.mockRejectedValueOnce(new Error('network down'));
    const events: string[] = [];
    installAudio();
    const { result } = renderHook(() =>
      useVoiceDictation({ patientId: 'pat-1', onLifecycle: (e: string) => events.push(e) }),
    );
    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(1); });

    await act(async () => { result.current.stopListening(); });
    await waitFor(() => expect(result.current.canRetryTranscription).toBe(true));
    await act(async () => { result.current.retryTranscription(); });
    await waitFor(() => expect(result.current.transcript).toBe('server transcript'));

    // Both, in order. Emitting only the recovery would erase the failure from
    // the pilot data; emitting only the failure would make a rescued encounter
    // indistinguishable from a lost one.
    expect(events).toContain('transcription_failed');
    expect(events).toContain('transcription_recovered');
    expect(events.indexOf('transcription_failed')).toBeLessThan(
      events.indexOf('transcription_recovered'),
    );
  });

  it('does not report a recovery when the first attempt simply worked', async () => {
    const events: string[] = [];
    installAudio();
    const { result } = renderHook(() =>
      useVoiceDictation({ patientId: 'pat-1', onLifecycle: (e: string) => events.push(e) }),
    );
    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(1); });
    await act(async () => { result.current.stopListening(); });
    await waitFor(() => expect(result.current.transcript).toBe('server transcript'));

    expect(events).not.toContain('transcription_recovered');
  });

  /**
   * The tab-close guard. `beforeunload` only prompts if a listener calls
   * preventDefault, so the assertion is on defaultPrevented rather than on any
   * visible dialog, which jsdom does not render.
   */
  it('warns before the tab closes while a recording is still in memory', async () => {
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ patientId: 'pat-1' }));

    const quiet = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(quiet);
    expect(quiet.defaultPrevented).toBe(false);

    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(1); });

    const atRisk = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(atRisk);
    expect(atRisk.defaultPrevented).toBe(true);
  });

  it('stops warning once the recording has been transcribed', async () => {
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ patientId: 'pat-1' }));
    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(1); });
    await act(async () => { result.current.stopListening(); });
    await waitFor(() => expect(result.current.transcript).toBe('server transcript'));

    // Nothing is at risk any more, so closing the tab must not be interrupted —
    // a warning people meet after every finished note is one they learn to
    // dismiss without reading.
    const done = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(done);
    expect(done.defaultPrevented).toBe(false);
  });

  it('warns while a recording is held after a failed transcription', async () => {
    transcribeAudio.mockRejectedValueOnce(new Error('network down'));
    installAudio();
    const { result } = renderHook(() => useVoiceDictation({ patientId: 'pat-1' }));
    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(1); });
    await act(async () => { result.current.stopListening(); });
    await waitFor(() => expect(result.current.canRetryTranscription).toBe(true));

    const held = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true);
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
