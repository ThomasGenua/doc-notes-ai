// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { reloadBlocked } from '@/lib/updateSafety';

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));

const transcribeAudio = vi.fn();
vi.mock('@/lib/api/client', () => ({
  transcribeAudio: (...args: unknown[]) => transcribeAudio(...args),
}));

const { useVoiceDictation } = await import('./useVoiceDictation');

/**
 * The scribe's recording controls: which microphone, pause and resume, and what
 * happens when capture stops without anybody asking.
 *
 * Separate from useVoiceDictation.test.tsx, which covers the dictation surface
 * the short fields use. These drive the same hook through the encounter-shaped
 * paths only the ambient scribe takes.
 *
 * Everything here is simulated — a fake MediaStream, a fake AudioContext, a
 * fake SpeechRecognition. That is deliberate and it is also a limit: these
 * prove the hook's logic, not that a particular headset works. The hardware
 * checks are the manual matrix in docs/scribe-recording-test-matrix.md.
 */

interface FakeTrack {
  stopped: boolean;
  onended: (() => void) | null;
  stop(): void;
}

const tracks: FakeTrack[] = [];
let contexts: Array<{ closed: boolean; state: string; onstatechange: (() => void) | null }> = [];
let recognition: {
  started: boolean;
  onstart?: () => void;
  onend?: () => void;
  onresult?: (e: unknown) => void;
} | null = null;
/** Every ScriptProcessorNode the hook has attached, newest last. */
let processors: Array<{ onaudioprocess: ((e: unknown) => void) | null }> = [];

/** The capture graph currently receiving audio. */
const live = () => processors[processors.length - 1];

/**
 * Waits out one turn of the hook's watchdog.
 *
 * capturedSeconds and elapsedSeconds are published on a one-second interval
 * rather than on every audio buffer — twelve setStates a second would re-render
 * the whole scribe for a clock. Tests therefore have to wait for a tick rather
 * than assume one.
 */
const tick = () => new Promise((resolve) => setTimeout(resolve, 1_200));

/**
 * Feeds `seconds` of a constant tone into the live capture graph.
 *
 * A tone rather than silence: the hook's low-input warning watches amplitude,
 * so silence would make every recording look like a dead microphone.
 */
function feedAudio(seconds: number, amplitude = 0.5) {
  const samples = new Float32Array(Math.round(48_000 * seconds)).fill(amplitude);
  live()?.onaudioprocess?.({ inputBuffer: { getChannelData: () => samples } });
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
  (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition = function () {
    const instance = new FakeRecognition();
    recognition = instance as unknown as typeof recognition;
    return instance;
  };
}

function installAudio(getUserMedia?: ReturnType<typeof vi.fn>) {
  const gum = getUserMedia ?? vi.fn(async () => {
    const track: FakeTrack = { stopped: false, onended: null, stop() { this.stopped = true; } };
    tracks.push(track);
    return { getTracks: () => [track] };
  });
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: gum },
  });

  (globalThis as unknown as { AudioContext: unknown }).AudioContext = function () {
    const ctx = {
      closed: false,
      state: 'running',
      onstatechange: null,
      sampleRate: 48_000,
      destination: {},
      createMediaStreamSource: () => ({ connect: () => {}, disconnect: () => {} }),
      createScriptProcessor: () => {
        const node = { onaudioprocess: null, connect: () => {}, disconnect: () => {} };
        processors.push(node);
        return node;
      },
      createGain: () => ({ gain: { value: 1 }, connect: () => {}, disconnect: () => {} }),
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
  processors = [];
  recognition = null;
  transcribeAudio.mockReset();
  transcribeAudio.mockResolvedValue({ data: { text: 'server transcript' }, error: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A scribe-shaped hook: server transcription, audio retained, segments flushed. */
function scribe(options: Record<string, unknown> = {}) {
  return renderHook(() => useVoiceDictation({
    retainAudio: true,
    patientId: 'patient-1',
    aiConsent: true,
    ...options,
  }));
}

describe('choosing the microphone', () => {
  it('records from the device that was chosen, not the system default', () => {
    // The whole point of the picker. Passing the id anywhere other than the
    // actual getUserMedia call would show one microphone and record another.
    installSpeechRecognition();
    const gum = installAudio();
    const { result } = scribe({ deviceId: 'headset-1' });

    act(() => { void result.current.startListening(); });

    expect(gum).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'headset-1' } } });
  });

  it('leaves short-field dictation asking for audio exactly as before', async () => {
    // The regression guard for the chat box, the vitals form and the note
    // editor: none of them passes a device, and none of them should start
    // sending a constraint object.
    installSpeechRecognition();
    const gum = installAudio();
    const { result } = renderHook(() => useVoiceDictation());

    await act(async () => { await result.current.startListening(); });

    expect(gum).toHaveBeenCalledWith({ audio: true });
  });

  it('suppresses the browser preview when it would describe a different microphone', async () => {
    // SpeechRecognition always opens the system default. On a chosen headset
    // its words come from the laptop lid — and words on screen from the wrong
    // microphone look exactly like proof the recording is working.
    installSpeechRecognition();
    installAudio();
    const { result } = scribe({ deviceId: 'headset-1', browserPreview: true });

    await act(async () => { await result.current.startListening(); });

    expect(result.current.isRecording).toBe(true);
    expect(recognition!.started).toBe(false);
    expect(result.current.previewUnavailableForDevice).toBe(true);
  });

  it('still previews on the default device, where the two agree', async () => {
    installSpeechRecognition();
    installAudio();
    const { result } = scribe({ deviceId: null, browserPreview: true });

    await act(async () => { await result.current.startListening(); });

    expect(recognition!.started).toBe(true);
    expect(result.current.previewUnavailableForDevice).toBe(false);
  });

  it('reports a start failure and stays ready, rather than showing "Recording"', async () => {
    // Permission denial and a missing device both land here. What must not
    // happen is the screen claiming to record when getUserMedia refused.
    installSpeechRecognition();
    installAudio(vi.fn(async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); }));
    const { result } = scribe();

    await act(async () => { await result.current.startListening(); });

    expect(result.current.recordingState).toBe('ready');
    expect(result.current.isRecording).toBe(false);
    expect(result.current.error).toMatch(/microphone/i);
  });
});

describe('pause and resume', () => {
  it('releases the microphone on pause and stops the preview', async () => {
    // Pausing must actually stop capturing, not merely stop displaying. A
    // "paused" recording still holding the device keeps the browser's
    // recording indicator lit through a conversation the clinician stepped out
    // of — which is what the button was pressed to prevent.
    installSpeechRecognition();
    installAudio();
    const { result } = scribe();

    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(1); });
    await act(async () => { result.current.pauseListening(); });

    expect(result.current.recordingState).toBe('paused');
    expect(result.current.isRecording).toBe(false);
    // Paused is not safe to reload: the current encounter still owns audio.
    expect(reloadBlocked()).toBe(true);
    expect(tracks[0].stopped).toBe(true);
    expect(contexts[0].closed).toBe(true);
    expect(recognition!.started).toBe(false);
  });

  it('captures nothing while paused', async () => {
    // The graph is gone, so there is no path for audio to arrive — but the
    // property worth asserting is the outcome: captured time does not move.
    installSpeechRecognition();
    installAudio();
    const { result } = scribe();

    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(2); });
    await act(async () => { result.current.pauseListening(); });
    const atPause = result.current.capturedSeconds;

    // Anything still holding a reference to the old node must not be able to
    // add to the encounter.
    act(() => { processors[0].onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(48_000) } }); });

    expect(result.current.capturedSeconds).toBe(atPause);
    expect(atPause).toBeCloseTo(2, 1);
  });

  it('appends after the pause instead of restarting the encounter', async () => {
    // The duplication and ordering requirement. Resuming re-opens a microphone
    // but must not reset the buffer: the first half of the consultation stays,
    // and is not uploaded a second time as a duplicate segment.
    installSpeechRecognition();
    installAudio();
    const flushed: number[] = [];
    const onFlushSegment = vi.fn(async (chunks: Int16Array[], seconds: number) => {
      flushed.push(seconds);
      return true;
    });
    const { result } = scribe({ onFlushSegment });

    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(4); });
    await act(async () => { result.current.pauseListening(); });

    expect(flushed).toEqual([expect.closeTo(4, 1)]);
    const capture = result.current.currentCaptureId;
    expect(capture).toBeTruthy();

    await act(async () => { await result.current.resumeListening(); });
    expect(result.current.currentCaptureId).toBe(capture);
    expect(result.current.recordingState).toBe('recording');
    act(() => { feedAudio(3); });

    // Seven seconds captured in total, across two capture graphs.
    await act(async () => { await tick(); });
    expect(result.current.capturedSeconds).toBeCloseTo(7, 1);

    await act(async () => { result.current.stopListening(); });

    expect(result.current.audio?.captureId).toBe(capture);
    // The second flush carries only what came after the first: no segment is
    // written twice, and the two are in the order they were spoken.
    expect(flushed).toEqual([expect.closeTo(4, 1), expect.closeTo(3, 1)]);
  });

  it('does not discard the recording while the pause flush is still in flight', async () => {
    // The window that matters. Pause clears isListening immediately but only
    // waits for the tail to be written durably, which on a real connection
    // takes time. The graph must already be released. React's teardown net — the effect that
    // catches a recording whose recognition ended on its own — runs in
    // between. Unguarded, it empties the buffer
    // and takes the consultation with it, and it is invisible on a fast flush.
    installSpeechRecognition();
    installAudio();
    let releaseFlush: (ok: boolean) => void = () => {};
    const onFlushSegment = vi.fn(() => new Promise<boolean>((r) => { releaseFlush = r; }));
    const { result } = scribe({ onFlushSegment });

    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(6); });

    act(() => { result.current.pauseListening(); });
    expect(tracks[0].stopped).toBe(true);
    expect(contexts[0].closed).toBe(true);
    // Even while storage is stalled, the paused microphone cannot append.
    act(() => { feedAudio(2); });
    // Let React commit the isListening:false render and run its effects while
    // the flush is still pending, with the microphone already released.
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { releaseFlush(true); });

    expect(result.current.recordingState).toBe('paused');
    expect(result.current.capturedSeconds).toBeCloseTo(6, 1);

    // And the six seconds really are still there to transcribe.
    await act(async () => { result.current.stopListening(); });
    await waitFor(() => expect(transcribeAudio).toHaveBeenCalled());
  });

  it('keeps audio retryable when a pause upload rejects', async () => {
    installSpeechRecognition();
    installAudio();
    const onFlushSegment = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(true);
    const { result } = scribe({ onFlushSegment });
    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(4); });
    await act(async () => { result.current.pauseListening(); });
    expect(result.current.recordingState).toBe('paused');
    expect(result.current.flushFailed).toBe(true);
    expect(tracks[0].stopped).toBe(true);
    await act(async () => { await result.current.resumeListening(); });
    expect(result.current.flushFailed).toBe(true);
    act(() => { feedAudio(2); });
    await act(async () => { result.current.pauseListening(); });
    expect(onFlushSegment).toHaveBeenCalledTimes(3);
    expect(onFlushSegment.mock.calls[1][0]).toBe(onFlushSegment.mock.calls[0][0]);
    expect(onFlushSegment.mock.calls.map(call => call[1])).toEqual([
      expect.closeTo(4, 1), expect.closeTo(4, 1), expect.closeTo(2, 1),
    ]);
    expect(result.current.flushFailed).toBe(false);
  });

  it('finishing joins a slow periodic save, then saves the final tail before becoming ready', async () => {
    installSpeechRecognition();
    const gum = installAudio();
    const interval = vi.spyOn(globalThis, 'setInterval');
    const releases: Array<(ok: boolean) => void> = [];
    const onFlushSegment = vi.fn((_chunks: Int16Array[], _seconds: number) => new Promise<boolean>(resolve => { releases.push(resolve); }));
    const { result } = scribe({ onFlushSegment });
    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(30); });
    const periodic = interval.mock.calls.find(call => call[1] === 30_000)?.[0];
    expect(typeof periodic).toBe('function');
    await act(async () => { (periodic as () => void)(); });
    expect(onFlushSegment).toHaveBeenCalledTimes(1);
    act(() => { feedAudio(2); });
    await act(async () => { result.current.stopListening(); });
    expect(tracks[0].stopped).toBe(true);
    expect(result.current.recordingState).toBe('finishing');
    expect(result.current.isSavingRecovery).toBe(true);
    expect(result.current.isTranscribing).toBe(false); // The model already replied.
    await act(async () => { await result.current.startListening(); });
    expect(gum).toHaveBeenCalledTimes(1);
    await act(async () => { releases[0](true); });
    expect(onFlushSegment).toHaveBeenCalledTimes(2);
    expect(result.current.recordingState).toBe('finishing');
    await act(async () => { releases[1](true); });
    expect(result.current.recordingState).toBe('ready');
    expect(result.current.isSavingRecovery).toBe(false);
    expect(onFlushSegment.mock.calls.map(call => call[1])).toEqual([expect.closeTo(30, 1), expect.closeTo(2, 1)]);
  });

  it('keeps a failed final save retryable and warns before tab close after transcription succeeds', async () => {
    installSpeechRecognition();
    const gum = installAudio();
    const onFlushSegment = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const { result } = scribe({ onFlushSegment });
    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(4); });
    await act(async () => { result.current.stopListening(); });
    expect(result.current.recordingState).toBe('ready');
    expect(result.current.transcript).toBe('server transcript');
    expect(result.current.flushFailed).toBe(true);
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
    await act(async () => { await result.current.startListening(); });
    expect(gum).toHaveBeenCalledTimes(1);
    await act(async () => { await result.current.retryRecoverySave(); });
    expect(onFlushSegment.mock.calls[1][0]).toBe(onFlushSegment.mock.calls[0][0]);
    expect(result.current.flushFailed).toBe(false);
    const done = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(done);
    expect(done.defaultPrevented).toBe(false);
    expect(reloadBlocked()).toBe(false); // The retry confirmed the entire audio write.
  });

  it('an explicit Clear releases a failed recovery buffer without another upload', async () => {
    installSpeechRecognition();
    const gum = installAudio();
    const onFlushSegment = vi.fn().mockResolvedValue(false);
    const { result } = scribe({ onFlushSegment });
    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(2); });
    await act(async () => { result.current.stopListening(); });
    act(() => { result.current.clearAudio(); });
    expect(result.current.flushFailed).toBe(false);
    expect(result.current.audio).toBeNull();
    await act(async () => { await result.current.retryRecoverySave(); });
    expect(onFlushSegment).toHaveBeenCalledTimes(1);
    await act(async () => { await result.current.startListening(); });
    expect(gum).toHaveBeenCalledTimes(2);
  });

  it('keeps the elapsed clock running through a pause while captured time stops', async () => {
    // The two are shown separately because they answer different questions:
    // how long the visit has taken, and how much audio actually exists.
    installSpeechRecognition();
    installAudio();
    const { result } = scribe();

    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(5); });
    await act(async () => { result.current.pauseListening(); });

    await act(async () => { await tick(); });
    expect(result.current.elapsedSeconds).toBeGreaterThan(0);
    expect(result.current.capturedSeconds).toBeCloseTo(5, 1);
  });

  it('finishes from paused without re-opening the microphone', async () => {
    // Requiring a resume first would mean opening a device purely to close it
    // again, and would fail outright if it had been unplugged meanwhile.
    installSpeechRecognition();
    installAudio();
    const gum = installAudio();
    const { result } = scribe();

    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(6); });
    await act(async () => { result.current.pauseListening(); });
    const callsBeforeFinish = gum.mock.calls.length;

    await act(async () => { result.current.stopListening(); });

    expect(gum.mock.calls.length).toBe(callsBeforeFinish);
    await waitFor(() => expect(transcribeAudio).toHaveBeenCalled());
    await waitFor(() => expect(result.current.recordingState).toBe('ready'));
  });

  it('reports a failed resume without losing what was already captured', async () => {
    // The device can disappear during the pause. That must not cost the first
    // half of the consultation.
    installSpeechRecognition();
    let calls = 0;
    installAudio(vi.fn(async () => {
      calls += 1;
      if (calls > 1) throw Object.assign(new Error('gone'), { name: 'NotFoundError' });
      const track: FakeTrack = { stopped: false, onended: null, stop() { this.stopped = true; } };
      tracks.push(track);
      return { getTracks: () => [track] };
    }));
    const { result } = scribe();

    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(4); });
    await act(async () => { result.current.pauseListening(); });
    await act(async () => { await result.current.resumeListening(); });

    // Still paused, NOT ready. Dropping to ready here would put four seconds
    // of consultation beyond both Finish and a second Resume.
    expect(result.current.recordingState).toBe('paused');
    expect(result.current.error).toMatch(/could not be re-opened/i);

    // Still finishable, and the audio is still there to transcribe.
    await act(async () => { result.current.stopListening(); });
    await waitFor(() => expect(transcribeAudio).toHaveBeenCalled());
  });
});

describe('interruptions', () => {
  it('stops saying "Recording" when the microphone is disconnected', async () => {
    installSpeechRecognition();
    installAudio();
    const { result } = scribe();

    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(3); });
    await act(async () => { tracks[0].onended?.(); });

    expect(result.current.recordingState).toBe('interrupted');
    expect(result.current.isRecording).toBe(false);
    expect(result.current.isListening).toBe(false);
    expect(result.current.interruption).toBe('device-disconnected');
  });

  it('never resumes or finishes an interrupted encounter by itself', async () => {
    // Both would be guesses about a consultation still happening in the room.
    installSpeechRecognition();
    installAudio();
    const { result } = scribe();

    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(3); });
    await act(async () => { tracks[0].onended?.(); });

    await new Promise((r) => setTimeout(r, 50));
    expect(result.current.recordingState).toBe('interrupted');
    expect(transcribeAudio).not.toHaveBeenCalled();
  });

  it('flushes what was captured before the microphone died', async () => {
    // The recovery requirement: an interruption is exactly when the audio has
    // to already be somewhere durable.
    installSpeechRecognition();
    installAudio();
    const onFlushSegment = vi.fn(async (_chunks: Int16Array[], _seconds: number) => true);
    const { result } = scribe({ onFlushSegment });

    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(5); });
    await act(async () => { tracks[0].onended?.(); });

    expect(onFlushSegment).toHaveBeenCalledTimes(1);
    expect(onFlushSegment.mock.calls[0]![1]).toBeCloseTo(5, 1);
  });

  it('recovers on a deliberate resume, keeping the same encounter', async () => {
    installSpeechRecognition();
    installAudio();
    const { result } = scribe();

    await act(async () => { await result.current.startListening(); });
    act(() => { feedAudio(4); });
    await act(async () => { tracks[0].onended?.(); });
    await act(async () => { await result.current.resumeListening(); });

    expect(result.current.recordingState).toBe('recording');
    expect(result.current.interruption).toBeNull();

    act(() => { feedAudio(2); });
    await act(async () => { await tick(); });
    expect(result.current.capturedSeconds).toBeCloseTo(6, 1);
  });

  it('reports only the first cause when a dying device fires several', async () => {
    // Unplugging tends to raise ended, a context state change and a stall
    // within milliseconds. Showing the last one to arrive would be arbitrary.
    installSpeechRecognition();
    installAudio();
    const { result } = scribe();

    await act(async () => { await result.current.startListening(); });
    await act(async () => {
      tracks[0].onended?.();
      contexts[0].state = 'suspended';
      contexts[0].onstatechange?.();
    });

    expect(result.current.interruption).toBe('device-disconnected');
  });

  it('treats a quiet room as a warning, not as a failure', async () => {
    // The explicit requirement: a quiet conversation is not a device failure.
    // Buffers are still arriving, they are just near-silent.
    vi.useFakeTimers();
    try {
      installSpeechRecognition();
      installAudio();
      const { result } = scribe();

      await act(async () => { await result.current.startListening(); });
      // Twenty seconds of near-silence, delivered as real buffers.
      for (let i = 0; i < 20; i++) {
        act(() => { feedAudio(1, 0.0001); });
        await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      }

      expect(result.current.lowInput).toBe(true);
      // Still recording. Nothing was interrupted and nothing was discarded.
      expect(result.current.recordingState).toBe('recording');
      expect(result.current.interruption).toBeNull();
      expect(result.current.capturedSeconds).toBeCloseTo(20, 0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports capture that stops silently, where no event fires at all', async () => {
    // Backgrounding, a throttled graph, a driver that wedges: the cause is
    // unknowable but the symptom is not. No buffers for six seconds is not the
    // same observation as no sound, because silence still delivers buffers.
    vi.useFakeTimers();
    try {
      installSpeechRecognition();
      installAudio();
      const { result } = scribe();

      await act(async () => { await result.current.startListening(); });
      act(() => { feedAudio(2); });
      await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });

      expect(result.current.recordingState).toBe('interrupted');
      expect(result.current.interruption).toBe('capture-stalled');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('repeated clicks and stale replies', () => {
  it('opens one microphone however many times Record is clicked', async () => {
    installSpeechRecognition();
    const gum = installAudio();
    const { result } = scribe();

    await act(async () => {
      void result.current.startListening();
      void result.current.startListening();
      void result.current.startListening();
    });

    expect(gum).toHaveBeenCalledTimes(1);
    expect(result.current.recordingState).toBe('recording');
  });

  it('ignores overlapping pause and resume', async () => {
    installSpeechRecognition();
    installAudio();
    const { result } = scribe();

    await act(async () => { await result.current.startListening(); });
    await act(async () => {
      result.current.pauseListening();
      result.current.pauseListening();
    });

    expect(result.current.recordingState).toBe('paused');
    expect(tracks.filter((t) => !t.stopped)).toHaveLength(0);
  });

  it('releases a microphone handed over after the encounter was reset', async () => {
    // A permission prompt left sitting open resolves long after the clinician
    // moved on. Without the guard the hook would quietly start recording with
    // a device nobody is expecting to be live.
    installSpeechRecognition();
    let release: ((s: unknown) => void) | null = null;
    const track: FakeTrack = { stopped: false, onended: null, stop() { this.stopped = true; } };
    installAudio(vi.fn(() => new Promise((resolve) => {
      release = resolve as (s: unknown) => void;
    })));
    const { result, unmount } = scribe();

    act(() => { void result.current.startListening(); });
    expect(result.current.recordingState).toBe('starting');

    // The panel closes while permission is still pending, then it is granted.
    unmount();
    await act(async () => { release!({ getTracks: () => [track] }); });

    expect(track.stopped).toBe(true);
  });
});
